import { setTimeout as wait } from 'node:timers/promises'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { join, delimiter } from 'node:path'
export function findCodex() {
  if (process.env.STARLING_CODEX) return process.env.STARLING_CODEX
  for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    const npm = join(
      dir,
      'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe',
    )
    const exe = join(dir, process.platform === 'win32' ? 'codex.exe' : 'codex')
    if (existsSync(npm)) return npm
    if (existsSync(exe)) return exe
  }
}
function extract(text) {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    throw Error('模型没有给出可解析的 JSON，未采纳本次结果')
  }
}
async function codexRequest(prompt, signal) {
  const dir = await mkdtemp(join(tmpdir(), 'starling-step-'))
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(
        findCodex(),
        [
          'exec',
          '--ephemeral',
          '--ignore-user-config',
          '--skip-git-repo-check',
          '--sandbox',
          'read-only',
          '--color',
          'never',
          '-',
        ],
        {
          cwd: dir,
          windowsHide: true,
          signal,
          stdio: ['pipe', 'pipe', 'ignore'],
        },
      )
      let text = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        text += chunk
        if (text.length > 200000) child.kill()
      })
      child.stdin.on('error', () => {})
      child.on('error', () => reject(Error('无法启动 Codex，或执行已中止')))
      child.on('close', (code) =>
        code === 0 ? resolve(text) : reject(Error('Codex 调用失败，请检查登录、网络和命令版本')),
      )
      child.stdin.end(prompt)
    })
  } finally {
    await rmdir(dir).catch(() => {})
  }
}
export async function askModel(engine, prompt, agent, abort, usage, report) {
  const signal = AbortSignal.any([abort, AbortSignal.timeout(120000)])
  if (engine === 'codex') return extract(await codexRequest(prompt, signal))
  if (engine !== 'chat') throw Error('未知模型来源')
  const endpoint = new URL(process.env.STARLING_MODEL_URL)
  if (endpoint.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname))
    throw Error('远程模型需要 HTTPS')
  const key = process.env.STARLING_MODEL_KEY
  const model = process.env['STARLING_MODEL_' + agent?.id.toUpperCase()] || process.env.STARLING_MODEL
  let response
  // Retry only explicit temporary refusals, never an ambiguous disconnect or invalid output.
  for (let attempt = 0; attempt <= 2; attempt++) {
    signal.throwIfAborted()
    response = await fetch(endpoint, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: false }),
    })
    if (![429, 503].includes(response.status) || attempt === 2) break
    const retryAfter = response.headers.get('retry-after')
    let pause = 500 * 2 ** attempt
    if (retryAfter) {
      const when = /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : Date.parse(retryAfter) - Date.now()
      if (!Number.isFinite(when) || when > 10000) break
      pause = Math.max(pause, when)
    }
    await response.body?.cancel()
    await report?.(
      'retry',
      '模型暂不可用 · ' + response.status + ' · ' + pause + ' 毫秒后第 ' + (attempt + 1) + ' 次重试',
    )
    await wait(pause, undefined, { signal })
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw Error('模型服务响应 ' + response.status)
  }
  const body = await response.json()
  if (usage && body.usage) {
    const input = Number(body.usage.prompt_tokens),
      output = Number(body.usage.completion_tokens)
    if ([input, output].every((n) => Number.isSafeInteger(n) && n >= 0))
      usage.push({ model, agent: agent?.id, input, output })
  }
  return extract(String(body.choices?.[0]?.message?.content || ''))
}
