import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { tmpdir } from 'node:os'
import { beforeDone } from './ops.mjs'
const check = (ok, message = '无法读取 Git 仓库') => {
  if (!ok) throw Error(message)
}
const safePath = (n) =>
  typeof n === 'string' &&
  n.length < 280 &&
  n.split('/').every((s) => s && !s.startsWith('.') && !/[\\:\x00-\x1f]/.test(s)) &&
  /\.(txt|md|diff|patch|js|mjs|jsx|ts|tsx|css|json|csv|html|py|go|java|rs|sql|yaml|yml|xml|c|cpp|h|vue|svelte|rb|toml)$/i.test(
    n,
  ) &&
  !/(?:credential|secret|token|private-key)/i.test(n)
function git(dir, args, input, extra = {}) {
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
    ...extra,
  }
  const r = spawnSync(
    'git',
    [
      '-c',
      'core.hooksPath=' + join(tmpdir(), 'starling-no-hooks-' + randomBytes(10).toString('hex')),
      '-c',
      'core.fsmonitor=false',
      '--no-pager',
      '--literal-pathspecs',
      ...args,
    ],
    { cwd: dir, windowsHide: true, input, timeout: 12000, maxBuffer: 8000000, encoding: 'utf8', env },
  )
  check(r.status === 0, 'Git 命令失败，请检查仓库、提交和分支')
  return r.stdout
}
const head = (dir) => git(dir, ['rev-parse', '--verify', 'HEAD']).trim()
const sha = (v) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v)
const fileList = (dir, base) =>
  git(dir, ['ls-tree', '-rz', base])
    .split('\0')
    .map((line) => {
      const m = /^(100644|100755) blob ([a-f0-9]+)\t(.*)$/.exec(line)
      return m && safePath(m[3]) ? { path: m[3], mode: m[1], oid: m[2] } : null
    })
    .filter(Boolean)
const content = (dir, f) => {
  check(Number(git(dir, ['cat-file', '-s', f.oid])) <= 80000, '文件过大，请选择小于 80 KB 的源文件')
  const text = git(dir, ['cat-file', 'blob', f.oid])
  check(!/[\u0000\ufffd]/.test(text) && text.length <= 24000, '请选择 24000 字以内的 UTF-8 文本')
  return text
}
export function gitAction(work, p) {
  const d = work.data,
    t = work.item(p.id),
    pr = d.projectInfo.find((x) => x.id === p.project || (!p.project && x.name === t?.project))
  check(pr, '请先选择项目')
  if (p.op === 'bind') {
    check(
      typeof p.path === 'string' && isAbsolute(p.path) && !p.path.startsWith('\\\\'),
      '请填写可信的本地 Git 仓库绝对路径',
    )
    const dir = realpathSync(p.path)
    check(realpathSync(git(dir, ['rev-parse', '--show-toplevel']).trim()) === dir, '请输入仓库根目录')
    check(
      !p.github || (/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(p.github) && !p.github.includes('..')),
      'GitHub 仓库格式为 owner/repo',
    )
    check(!p.branch || /^[a-zA-Z0-9/_-]{1,120}$/.test(p.branch), '分支名称无效')
    const base = head(dir)
    pr.repo = {
      dir,
      base,
      github: p.github || '',
      branch: p.branch || git(dir, ['branch', '--show-current']).trim() || 'main',
    }
    work.persist()
    return { base }
  }
  if (p.op === 'unbind') {
    delete pr.repo
    work.persist()
    return { ok: true }
  }
  const repo = pr.repo
  check(repo?.dir && t?.project === pr.name && !t.room, '项目还没有绑定仓库')
  const dir = repo.dir
  const base = head(dir)
  if (p.op === 'files') return { base, paths: fileList(dir, base).map((x) => x.path) }
  if (p.op === 'patch') {
    const delivery = t.deliveries?.find((x) => x.commit === p.commit)
    check(delivery && sha(delivery.commit) && sha(delivery.base))
    return {
      patch: git(dir, [
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--binary',
        delivery.base,
        delivery.commit,
      ]),
    }
  }
  check(
    !d.runs.some((r) => r.caseId === t.id && ['running', 'queued'].includes(r.status)),
    '请等待运行结束',
  )
  if (p.op === 'load') {
    check(p.base === base, '仓库已更新，请重新选择')
    const list = fileList(dir, base)
    const names = [...new Set(p.paths || [])]
    check(names.length && names.length <= 8, '请选择 1–8 个文件')
    check(!t.bundle || t.bundle.committed || p.replace === true, '替换当前工作副本前请确认')
    const files = names.map((path) => {
      const x = list.find((f) => f.path === path)
      check(x, '文件不在可选列表')
      const body = content(dir, x)
      return { ...x, body, before: body }
    })
    check(files.reduce((s, x) => s + x.body.length, 0) <= 60000, '文件总计不能超过 60000 字')
    t.bundle = { base, files, version: 1 }
    t.revision++
  } else {
    const b = t.bundle
    check(
      b && b.base === base && b.version === p.version && !b.committed,
      '仓库基线或文件版本已变化，请重新打开',
    )
    if (p.op === 'modify') {
      const f = b.files.find((x) => x.path === p.path)
      check(
        f && typeof p.body === 'string' && p.body.length <= 24000 && !p.body.includes('\0'),
        '无效内容',
      )
      f.body = p.body
      b.version++
      t.revision++
    } else if (p.op === 'accept') {
      const r = d.runs.find((r) => r.id === p.run && r.caseId === t.id)
      check(
        r &&
          r.bundleRevision === b.version &&
          r.revision === t.revision &&
          r.bundleBase === base &&
          r.bundleChanges?.length,
        '变更已过期',
      )
      beforeDone(d, t)
      for (const x of r.bundleChanges) b.files.find((f) => f.path === x.path).body = x.body
      b.version++
      t.revision++
      r.bundleAccepted = true
    } else if (p.op === 'commit') {
      beforeDone(d, t)
      const changes = b.files.filter((f) => f.before !== f.body)
      check(changes.length && p.confirm === true && sha(base), '没有待提交的修改')
      const branch = 'starling/' + t.id + '-' + randomBytes(4).toString('hex')
      const temp = mkdtempSync(join(tmpdir(), 'starling-index-'))
      const index = { GIT_INDEX_FILE: join(temp, 'index') }
      try {
        git(dir, ['read-tree', base], undefined, index)
        for (const f of changes) {
          const oid = git(dir, ['hash-object', '-w', '--stdin'], f.body, index).trim()
          git(dir, ['update-index', '--add', '--cacheinfo', f.mode, oid, f.path], undefined, index)
        }
        const tree = git(dir, ['write-tree'], undefined, index).trim()
        const commit = git(
          dir,
          [
            '-c',
            'user.name=starling',
            '-c',
            'user.email=starling@localhost',
            'commit-tree',
            tree,
            '-p',
            base,
            '-m',
            t.id + ' ' + t.title,
          ],
          undefined,
          index,
        ).trim()
        check(sha(commit) && head(dir) === base, '仓库已变化')
        git(dir, ['update-ref', 'refs/heads/' + branch, commit, '0'.repeat(commit.length)])
        ;(t.deliveries ??= []).unshift({
          base,
          branch,
          commit,
          created: new Date().toISOString(),
          files: changes.map((x) => x.path),
        })
        b.committed = commit
        t.status = 'review'
      } finally {
        rmSync(temp, { recursive: true, force: true })
      }
    } else throw Error('未知仓库操作')
  }
  t.updated = new Date().toISOString()
  t.history.unshift({
    time: t.updated,
    text: {
      load: '载入仓库文件',
      modify: '更新工作副本',
      accept: '采纳 Agent 文件修改',
      commit: '创建独立分支',
    }[p.op],
  })
  work.persist()
  return { ok: true }
}
export async function githubAction(work, p, request = fetch) {
  const t = work.item(p.id),
    repo = work.data.projectInfo.find((x) => x.name === t?.project)?.repo
  check(repo?.github, '请先在项目中绑定 GitHub 仓库')
  const token = process.env.STARLING_GITHUB_TOKEN
  const api = async (path, body) => {
    const res = await request('https://api.github.com/repos/' + repo.github + '/' + path, {
      method: body ? 'POST' : 'GET',
      signal: AbortSignal.timeout(20000),
      redirect: 'error',
      headers: {
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    check(res.ok, 'GitHub 请求未完成 · HTTP ' + res.status + '，请先检查远端分支与 PR 后再重试')
    return res.json()
  }
  let pr, branch
  if (p.op === 'publish') {
    const s = t.deliveries?.find((x) => x.commit === p.commit)
    check(s && token && p.confirm === true, '未配置凭据或缺少提交确认')
    beforeDone(work.data, t)
    const root = await api('git/commits/' + s.base)
    const tree = await api('git/trees', {
      base_tree: root.tree.sha,
      tree: s.files.map((path) => {
        const f = fileList(repo.dir, s.commit).find((x) => x.path === path)
        check(f)
        return { path, mode: f.mode, type: 'blob', content: content(repo.dir, f) }
      }),
    })
    const commit = await api('git/commits', {
      message: t.id + ' ' + t.title,
      tree: tree.sha,
      parents: [s.base],
    })
    branch = s.branch
    await api('git/refs', { ref: 'refs/heads/' + branch, sha: commit.sha })
    pr = await api('pulls', {
      title: t.id + ' ' + t.title,
      head: branch,
      base: repo.branch,
      body: 'starling · ' + t.id,
      draft: true,
    })
  } else {
    check(Number.isSafeInteger(p.number) && p.number > 0, '请填写 PR 编号')
    pr = await api('pulls/' + p.number)
  }
  const current = work.item(p.id)
  const record = {
    number: pr.number,
    title: pr.title,
    state: pr.merged ? 'merged' : pr.state,
    url: 'https://github.com/' + repo.github + '/pull/' + pr.number,
    branch: pr.head?.ref || branch,
  }
  current.prs = [record, ...(current.prs || []).filter((x) => x.number !== pr.number)]
  if (p.finish && pr.merged) {
    beforeDone(work.data, current)
    check(
      current.prs.every((r) => r.state === 'merged'),
      '有关联 PR 尚未合并',
    )
    current.status = 'done'
  }
  current.updated = new Date().toISOString()
  current.history.unshift({
    time: current.updated,
    text: '关联 GitHub PR #' + pr.number + ' · ' + record.state,
  })
  work.persist()
  return record
}
