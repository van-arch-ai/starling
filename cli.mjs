import { setTimeout as wait } from 'node:timers/promises'
import { findCodex, askModel } from './app/provider.mjs'
import { analyze } from './app/goa.mjs'
import { execute } from './app/tasks.mjs'
const [cmd, arg, more] = process.argv.slice(2)
const base = new URL(process.env.STARLING_URL || 'http://127.0.0.1:4387')
if (base.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))
  throw Error('远程服务要求 HTTPS')
const token = process.env.STARLING_TOKEN
async function call(path, p) {
  const res = await fetch(new URL('/api/' + path, base), {
    method: p ? 'POST' : 'GET',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'X-Starling': '1',
      'X-Workspace': process.env.STARLING_SPACE || 'main',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: p ? JSON.stringify(p) : undefined,
    signal: AbortSignal.timeout(25000),
  })
  const x = await res.json()
  if (!res.ok) throw Error(x.error || '请求失败')
  return x
}
async function worker() {
  if (!token) throw Error('请配置 STARLING_TOKEN 执行端令牌')
  while (true) {
    try {
      const engines = [
        'local',
        ...(findCodex() ? ['codex'] : []),
        ...(process.env.STARLING_MODEL_URL && process.env.STARLING_MODEL ? ['chat'] : []),
      ]
      const { job, id, lease } = await call('worker', { op: 'poll', name: arg || '远程 Daemon', engines })
      if (job) {
        const controller = new AbortController()
        const send = async (op, data) => {
          const x = await call('worker', { op, id, lease, ...data })
          if (x.cancel) controller.abort()
        }
        const timer = setInterval(() => send('heartbeat').catch(() => controller.abort()), 5000)
        try {
          const usage = []
          const fn = job.template === 'work' || job.mode === 'leader' ? execute : analyze
          const result = await fn(
            job,
            async (phase, label) => {
              controller.signal.throwIfAborted()
              await send('step', { phase, label })
            },
            (prompt, agent) =>
              askModel(job.engine, prompt, agent, controller.signal, usage, (phase, label) =>
                send('step', { phase, label }),
              ),
          )
          result.usage = usage
          await send('finish', { result })
        } catch (e) {
          await send('fail', { error: e.message })
        } finally {
          clearInterval(timer)
          controller.abort()
        }
      }
    } catch (e) {
      console.error(e.message)
    }
    await wait(2500)
  }
}
if (cmd === 'env') console.log(await call('preview', { id: arg, op: more || 'status' }))
else if (cmd === 'worker') await worker()
else if (cmd === 'list') {
  const s = await call('state')
  console.table(
    s.cases
      .filter((t) => !t.room && !t.runOnly && !t.trashed)
      .map(({ id, title, status, assignee }) => ({ id, title, status, assignee })),
  )
} else if (cmd === 'show') console.log((await call('state')).cases.find((t) => t.id === arg))
else if (cmd === 'search') console.log(await call('search', { q: arg }))
else if (cmd === 'create')
  console.log(await call('action', { action: 'issue', title: arg, intent: more }))
else if (cmd === 'comment') console.log(await call('action', { action: 'reply', id: arg, body: more }))
else if (cmd === 'run') console.log(await call('action', { action: 'dispatch', id: arg, target: more }))
else if (
  ['agents', 'squads', 'docs', 'shortcuts', 'projects', 'runs', 'workflows', 'notes'].includes(cmd)
) {
  const key = cmd === 'projects' ? 'projectInfo' : cmd
  const list = (await call('state'))[key]
  if (arg) {
    const x = list.find((x) => x.id === arg)
    if (!x) throw Error('没有找到指定记录')
    console.log(JSON.stringify(x, null, 2))
  } else
    console.table(
      list
        .filter((x) => !x.deleted && !x.archived)
        .map((x) => ({
          id: x.id,
          name: x.name || x.title || x.caseId,
          status: x.status || x.state || x.role || x.mode || '',
          revision: x.revision || '',
        })),
    )
} else if (cmd === 'quick')
  console.log(await call('action', { action: 'useShortcut', id: arg, shortcut: more }))
else if (cmd === 'handoff')
  console.log(await call('action', { action: 'change', id: arg, fields: { assignee: more } }))
else if (cmd === 'stop') console.log(await call('action', { action: 'stop', id: arg }))
else if (cmd === 'action') console.log(await call('action', JSON.parse(arg)))
else
  console.log(
    'node cli.mjs list | show ST-1 | create 标题 描述 | comment ST-1 正文 | run ST-1 graph | search 词 | env ST-1 start/status/restart/stop | agents/squads/docs/shortcuts/projects/runs/workflows/notes [ID] | quick ST-1 操作ID | handoff ST-1 qa | stop ST-1 | action JSON | worker 名称',
  )
