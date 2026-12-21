import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { start } from '../server.mjs'
import { githubAction } from '../app/git.mjs'
import { execute } from '../app/tasks.mjs'
process.env.STARLING_SHARED_KB = '0'
async function boot(t) {
  const dir = await mkdtemp(join(tmpdir(), 'starling-platform-'))
  const app = await start({ port: 0, dir, empty: true })
  t.after(async () => {
    await app.close()
    await rm(dir, { force: true, recursive: true, maxRetries: 5 })
  })
  function client(token, space = 'main') {
    let cookie = ''
    const request = async (path, data, status = 200) => {
      const res = await fetch(app.origin + '/api/' + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          'X-Workspace': space,
          'X-Starling': '1',
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
      })
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      const r = await res.json()
      assert.equal(
        res.status,
        status,
        path + ' ' + (data?.action || data?.op || '') + ': ' + (r.error || res.status),
      )
      return r
    }
    const act = async (action, p = {}, status) => (await request('action', { action, ...p }, status)).id
    const account = (op, p = {}, status) => request('account', { op, ...p }, status)
    const state = () => request('state')
    return { request, act, account, state, space: (s) => (space = s) }
  }
  return { ...client(), origin: app.origin, dir, client }
}
async function until(fn) {
  for (let i = 0; i < 120; i++) {
    const x = await fn()
    if (x) return x
    await delay(120)
  }
  throw Error('timeout')
}
test('local accounts, tenant boundaries, project ACL, independent inboxes and personal tokens', async (t) => {
  const { state, account, act, client, space } = await boot(t)
  const guest = client(),
    member = client(),
    password = 'example-test-only'
  await account('enable', { login: 'owner', password })
  await guest.request('state', null, 401)
  const a = await account('invite', { name: '只读', role: 'guest' })
  const b = await account('invite', { name: '贡献者', role: 'member' })
  await guest.account('join', { login: 'reader', password, code: a.code })
  await member.account('join', { login: 'worker', password, code: b.code })
  await client().account('join', { login: 'another', password, code: b.code }, 400)
  const project = await act('manageProject', { name: 'restricted' })
  const id = await act('issue', { project: 'restricted', title: 'private title' })
  const doc = await act('doc', { title: 'secret document', project: 'restricted', body: 'internal' })
  await act('note', { id, title: 'secret note', body: 'hidden' })
  await act('projectOptions', { id: project, private: true })
  const v = await member.state()
  assert.ok(!v.cases.some((t) => t.id === id))
  assert.ok(!v.docs.some((x) => x.id === doc))
  assert.ok(!v.notes.length)
  await member.act('change', { id, fields: { title: 'new' } }, 400)
  await guest.act('issue', { title: 'test' }, 400)
  const uid = v.account.uid
  await act('projectOptions', { id: project, private: true, members: [uid] })
  assert.ok((await member.state()).cases.some((t) => t.id === id))
  await member.act('reply', { id, body: 'ack' })
  assert.equal((await state()).cases[0].comments[0].who, '贡献者')
  await act('issue', { title: 'public', assignee: uid })
  await member.act('read')
  assert.ok((await state()).inbox.some((e) => !e.read))
  assert.ok((await member.state()).inbox.every((e) => e.read))
  const second = (await account('create', { name: 'other' })).id
  await client().request('state', null, 401)
  space(second)
  assert.equal((await state()).cases.length, 0)
  member.space(second)
  await member.request('state', null, 403)
  await account('grant', { id: uid, role: 'member' })
  await member.act('issue', { title: 'space two' })
  space('main')
  assert.equal((await state()).cases.length, 2)
  const token = (await account('key', { scope: 'read', name: 'read-only' })).code
  const reader = client(token)
  await reader.act('issue', { title: 'no' }, 400)
  assert.equal((await reader.state()).account.keys.length, 0)
  assert.deepEqual(
    (await reader.state()).account.spaces.map((x) => x.id),
    ['main'],
  )
  await account('revoke', { id: (await state()).account.keys[0].id })
  await reader.request('state', null, 401)
  await account('archive', { id: second })
  await member.request('state', null, 403)
  await account('restore', { id: second })
  assert.equal((await member.state()).cases.length, 1)
  await member.account('logout')
  await member.request('state', null, 401)
  await member.account('login', { login: 'worker', password })
  assert.equal((await member.state()).account.uid, uid)
})
test('workflow handoff, relations, versions, comments, event wakeups and webhook idempotence', async (t) => {
  const { act, state, request } = await boot(t)
  const project = await act('manageProject', { name: 'work' })
  const workflow = await act('workflow', {
    name: 'pipeline',
    steps: [
      { name: 'dev', who: 'build', status: 'working' },
      { name: 'review', who: 'qa', status: 'review', instruction: 'verification' },
    ],
  })
  await act('projectOptions', { id: project, workflow })
  const id = await act('issue', { title: 'main', project: 'work' })
  const other = await act('issue', { title: 'pre', project: 'work' })
  await act('relation', { id, other, kind: 'depends' })
  await act('relation', { id: other, other: id, kind: 'depends' }, 400)
  await act('change', { id, fields: { status: 'done' } }, 400)
  await act('wake', { id, kind: 'status', waitFor: other, status: 'done', text: 'Follow up' })
  await act('change', { id: other, fields: { status: 'done' } })
  await until(async () => (await state()).wakes[0].fired)
  await act('advance', { id, step: 1, start: true })
  const done = await until(async () => {
    const s = await state()
    return s.runs[0]?.status === 'done' && s
  })
  assert.equal(done.runs[0].instruction, 'verification')
  assert.equal(done.cases.find((x) => x.id === id).assignee, 'qa')
  await act('reply', { id, body: 'a comment' })
  const comment = (await state()).cases.find((x) => x.id === id).comments[0].id
  await act('commentEdit', { id, comment, body: 'new text' })
  await act('reaction', { id, comment })
  const c = (await state()).cases.find((x) => x.id === id)
  assert.ok(c.comments[0].thumbs.length)
  assert.equal(c.sources.at(-2).superseded, true)
  const doc = await act('doc', { title: 'test', body: 'hello', project: 'work' })
  await act('doc', { id: doc, title: 'test', body: 'updated', revision: 1, project: 'work' })
  await act('doc', { id: doc, title: 'test', body: 'conflict', revision: 1, project: 'work' }, 400)
  await act('doc', { id: doc, op: 'recover', version: 1, revision: 2 })
  assert.equal((await state()).docs[0].body, 'hello')
  const timer = await act('timer', {
    title: 'trigger',
    intent: 'listen',
    schedule: 'hook',
    assignee: 'qa',
    runOnly: true,
  })
  const key = await act('hook', { id: timer })
  const p = { secret: key, id: timer, event: 'evt1', text: 'hello' }
  await request('hook', { ...p, secret: 'bad' }, 403)
  const x = await request('hook', p),
    y = await request('hook', p)
  assert.equal(x.id, y.id)
  const s = await state()
  assert.equal(s.timers[0].history.length, 1)
  assert.ok(s.cases[0].runOnly)
  assert.ok(!JSON.stringify(s).includes(key))
})
test('local Git branch preserves HEAD, working tree and staging area; PR fixture', async (t) => {
  const { act, state, request } = await boot(t)
  const repo = await mkdtemp(join(tmpdir(), 'starling-repo-'))
  t.after(() => rm(repo, { recursive: true, force: true, maxRetries: 3 }))
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, windowsHide: true, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'core.autocrlf', 'false')
  await writeFile(join(repo, 'src.js'), 'a\n')
  await writeFile(join(repo, 'readme.md'), 'readme')
  git('add', '.')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-qm', 'init')
  await writeFile(join(repo, 'src.js'), 'staged\n')
  git('add', 'src.js')
  await writeFile(join(repo, 'src.js'), 'unstaged\n')
  const project = await act('manageProject', { name: 'git' })
  const id = await act('issue', { title: 'branch', project: 'git' })
  await request('git', { op: 'bind', project, path: repo, github: 'demo/repo' })
  const { base, paths } = await request('git', { op: 'files', id })
  assert.equal(paths.length, 2)
  await request('git', { op: 'load', id, base, paths })
  await request('git', { op: 'modify', id, version: 1, path: 'src.js', body: 'change\n' })
  await request('git', { op: 'commit', id, version: 1, confirm: true }, 400)
  await request('git', { op: 'commit', id, version: 2, confirm: true })
  const d = await state(),
    delivery = d.cases[0].deliveries[0]
  assert.equal(git('show', delivery.branch + ':src.js'), 'change')
  assert.equal(git('rev-parse', 'HEAD'), base)
  assert.equal(git('show', ':src.js'), 'staged')
  assert.equal(await readFile(join(repo, 'src.js'), 'utf8'), 'unstaged\n')
  assert.match((await request('git', { op: 'patch', id, commit: delivery.commit })).patch, /\+change/)
  const calls = []
  process.env.STARLING_GITHUB_TOKEN = 'synthetic'
  const fixture = async (url, opts) => {
    calls.push([url, opts])
    return {
      ok: true,
      json: async () => ({ number: 3, title: 'test', tree: { sha: 'x' }, sha: 'x', state: 'open' }),
    }
  }
  await githubAction(
    { data: d, item: () => d.cases[0], persist: () => {} },
    { id, op: 'publish', confirm: true, commit: delivery.commit },
    fixture,
  )
  assert.equal(calls.length, 5)
  assert.ok(JSON.parse(calls[4][1].body).draft)
})
test('independent CLI worker registers, leases, executes and returns a real local job', async (t) => {
  const { origin, act, state, account } = await boot(t)
  await account('enable', { login: 'owner', password: 'user-test-only' })
  const key = await account('key', { name: 'synthetic worker', scope: 'worker' })
  const worker = spawn(process.execPath, ['cli.mjs', 'worker', 'Automated'], {
    windowsHide: true,
    env: { ...process.env, STARLING_URL: origin, STARLING_SPACE: 'main', STARLING_TOKEN: key.code },
    stdio: 'ignore',
  })
  try {
    const w = await until(async () => (await state()).workers[0])
    const id = await act('issue', { title: 'remote test', assignee: 'graph' })
    await act('dispatch', { id, worker: w.id }, 400)
    await act('dispatch', { id, worker: w.id, approve: true })
    const r = await until(async () => {
      const s = (await state()).runs[0]
      return s.status === 'done' && s
    })
    assert.equal(r.result.ids.length, 3)
    assert.ok(r.steps[0].label.includes('Automated'))
  } finally {
    worker.kill()
  }
})

test('scoped knowledge, revision-pinned replacement and reversible conflict handling', async (t) => {
  const { act, state, request, account, client } = await boot(t)
  await account('enable', { login: 'owner', password: 'local-example' })
  const code = (await account('invite', { name: '测试', role: 'member' })).code
  const m = client()
  await m.account('join', { code, login: 'test-member', password: 'local-example' })
  const project = await act('manageProject', { name: 'Private' })
  await act('projectOptions', { id: project, private: true })
  const priv = await act('note', { title: '交接规范', project: 'Private', body: '私有项目内部指令' })
  const first = await act('note', { title: '交接规范', body: '旧版正文' })
  const next = await act('note', { title: '交接规范', body: '新版正文', collection: '评审' })
  const find = async (id) => (await state()).notes.find((n) => n.id === id)
  assert.equal((await find(first)).state, 'active')
  assert.equal((await find(next)).state, 'pending')
  assert.equal((await find(priv)).state, 'active')
  assert.ok(!(await m.state()).notes.some((n) => n.id === priv))
  assert.ok(!(await request('search', { q: '私有项目内部指令' })).some((n) => n.note === priv))
  await act('issue', { title: 'public', links: [priv] }, 400)
  await act('issue', { title: 'same', project: 'Private', links: [priv] })
  const publish = { note: next, revision: 1, op: 'publish' }
  await act('knowledge', publish, 400)
  await act('knowledge', { ...publish, replace: true, ids: [first + '@2'] }, 400)
  await act('knowledge', { ...publish, replace: true, ids: [first + '@1'] })
  assert.equal((await find(first)).state, 'revoked')
  assert.equal((await find(next)).state, 'active')
  await act('knowledge', { note: first, revision: 2, op: 'undo' })
  assert.equal((await find(first)).state, 'pending')
  const token = (await account('key', { scope: 'tasks', name: 'service' })).code
  const api = client(token)
  const n = await api.act('note', { title: '规则', body: '待审核', draft: false })
  assert.equal((await find(n)).state, 'pending')
  await api.act('issue', { title: '未授权', engine: 'chat', approve: true }, 400)
  await act('settings', { workspace: '合聚变', person: '示例', autoDispatch: true })
  const id = await act('issue', { assignee: 'qa', title: '逐项验证' })
  await until(async () => (await state()).runs.some((x) => x.caseId === id && x.status === 'done'))
})
test('real MCP stdio handshake, scoped tools, task lookup and candidate writing', async (t) => {
  const { account, origin, act, state } = await boot(t)
  await account('enable', { login: 'owner', password: 'local-example' })
  const id = await act('issue', { title: '联调示例' })
  const run = async (write) => {
    const token = (await account('key', { name: 'mcp', scope: write ? 'tasks' : 'read' })).code
    const child = spawn(process.execPath, ['mcp.mjs'], {
      env: {
        ...process.env,
        STARLING_SPACE: 'main',
        STARLING_MCP_WRITE: write ? '1' : '0',
        STARLING_TOKEN: token,
        STARLING_URL: origin,
      },
      windowsHide: true,
    })
    let out = '',
      err = ''
    child.stdout.on('data', (v) => (out += v))
    child.stderr.on('data', (v) => (err += v))
    const finished = new Promise((resolve, reject) => {
      child.on('error', reject)
      child.on('close', resolve)
    })
    const req = (id, method, params) =>
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    req(1, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    })
    req(2, 'tools/list', {})
    req(3, 'tools/call', { name: 'starling_read_issue', arguments: { id } })
    req(4, 'tools/call', {
      name: 'starling_propose_knowledge',
      arguments: { id, title: '来自工具', body: '未确认' },
    })
    child.stdin.end()
    assert.equal(await finished, 0, err)
    const rows = out
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
    assert.equal(rows.length, 4, err)
    assert.equal(rows[0].result.serverInfo.name, 'starling')
    assert.equal(rows[1].result.tools.length, write ? 10 : 6)
    assert.equal(JSON.parse(rows[2].result.content[0].text).title, '联调示例')
    assert.equal(!!rows[3].result?.isError || !!rows[3].error, !write)
  }
  await run(false)
  await run(true)
  const notes = (await state()).notes.filter((n) => n.title === '来自工具')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].state, 'pending')
})

test('gateway channels authenticate, isolate threads and deduplicate 6 message formats', async (t) => {
  const { act, state, request, account, client } = await boot(t)
  await account('enable', { login: 'owner', password: 'example-owner' })
  const external = client()
  const fixtures = {
    generic: { event: 'e1', room: 'a', thread: 'topic', body: 'Hello' },
    slack: { event_id: 'evt', event: { text: 'Hello', channel: 'a', ts: '1.1' } },
    lark: {
      header: { event_id: 'evt' },
      event: {
        message: {
          chat_id: 'a',
          message_type: 'text',
          content: JSON.stringify({ text: 'Hello' }),
          message_id: 'm',
        },
      },
    },
    telegram: { update_id: 11, message: { chat: { id: 4 }, message_id: 7, text: 'Hello' } },
    wechat: { MsgId: '123', FromUserName: 'chat', Content: 'Hello' },
    dingtalk: { msgId: '111', conversationId: 'room', text: { content: 'Hello' } },
  }
  for (const [provider, payload] of Object.entries(fixtures)) {
    const record = await act('channel', { op: 'create', name: provider, provider })
    await external.request('channel', { ...record, secret: 'other', payload }, 403)
    const post = (payload) => external.request('channel', { ...record, payload })
    const first = await post(payload)
    assert.equal((await post(payload)).id, first.id)
    if (provider === 'generic') {
      const other = await post({ ...payload, event: 'e2', body: 'follow up' })
      assert.equal(other.id, first.id)
      assert.equal((await state()).cases.find((t) => t.id === first.id).comments.length, 1)
      assert.notEqual((await post({ ...payload, room: 'second' })).id, first.id)
    }
    await act('channel', { op: 'rotate', id: record.id })
    await external.request('channel', { ...record, payload }, 403)
    const view = await state()
    assert.ok(!JSON.stringify(view).includes(record.secret) && !view.channels.some((c) => c.digest))
  }
  assert.equal((await state()).cases.length, 7)
})
test('project defaults, knowledge to workflow, source revocation and document provenance', async (t) => {
  const { act, state } = await boot(t)
  const project = '研发',
    pid = await act('manageProject', { name: project })
  const doc = await act('doc', { title: '标准', project, body: '交接时确认来源' })
  await act('note', { sourceDoc: doc, docRevision: 1, title: '标准', body: '内容' }, 400)
  const origin = await act('note', {
    sourceDoc: doc,
    docRevision: 1,
    project,
    title: '标准',
    body: '交接时确认来源',
  })
  const spec = {
    name: '核对',
    steps: [
      { name: '收集', who: 'plan' },
      { name: '审核', who: 'qa' },
    ],
    origin,
    revision: 1,
  }
  const workflow = await act('workflow', spec)
  await act('projectOptions', { id: pid, workflow })
  await act(
    'resources',
    { id: pid, documents: [doc], library: [origin], links: 'javascript:alert(1)' },
    400,
  )
  await act('resources', { id: pid, documents: [doc], library: [origin], links: 'https://example.org' })
  const id = await act('issue', { title: '确认', project })
  assert.deepEqual((await state()).cases[0].documents, [doc])
  await act('dispatch', { id })
  const done = await until(async () => {
    const r = (await state()).runs[0]
    return r.status === 'done' && r
  })
  assert.equal(done.related[0].id, origin)
  assert.equal(done.docs[0].id, doc)
  await act('knowledge', { note: origin, revision: 1, op: 'edit', title: '新版', body: '明确交接条件' })
  await act('dispatch', { id }, 400)
  await act('workflow', { ...spec, id: workflow, revision: 2 })
  await act('dispatch', { id })
  await until(async () => (await state()).runs[0].status === 'done')
})

test('snapshot, integrity verification and isolated multi-workspace recovery', async (t) => {
  const app = await boot(t)
  const { dir, act, account } = app
  const password = 'local-example'
  await account('enable', { login: 'owner', password })
  const api = (await account('key', { scope: 'read', name: 'cli' })).code
  await act('timer', { title: 'Reminder', intent: 'sample', minutes: 60 })
  const space = (await account('create', { name: '恢复示例' })).id
  app.space(space)
  const id = await act('issue', { title: 'Test restore' })
  const snapshot = join(dir, 'snapshot'),
    target = join(dir, 'restored')
  const cli = (...args) =>
    execFileSync(process.execPath, ['maintenance.mjs', ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: 'pipe',
      env: { ...process.env, STARLING_HOME: dir },
    })
  assert.match(cli('snapshot', snapshot), /2 个工作区/)
  assert.match(cli('verify', snapshot), /starling/)
  cli('restore', snapshot, target)
  assert.throws(() => cli('restore', snapshot, target))
  const restored = await start({ dir: target, port: 0, empty: true })
  try {
    const fetchState = (headers) => fetch(restored.origin + '/api/state', { headers })
    assert.equal((await fetchState({ Authorization: 'Bearer ' + api })).status, 401)
    const res = await fetch(restored.origin + '/api/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Starling': '1' },
      body: JSON.stringify({ op: 'login', login: 'owner', password }),
    })
    assert.equal(res.status, 200)
    const Cookie = res.headers.get('Set-Cookie').split(';')[0]
    assert.equal((await (await fetchState({ Cookie })).json()).timers[0].enabled, false)
    assert.equal((await (await fetchState({ Cookie, 'X-Workspace': space })).json()).cases[0].id, id)
  } finally {
    await restored.close()
  }
  await writeFile(join(snapshot, 'starling.sqlite'), 'invalid', { flag: 'a' })
  assert.throws(() => cli('verify', snapshot))
})

async function paired(t) {
  const team = await boot(t),
    other = team.client(),
    password = 'only-for-test'
  await team.account('enable', { login: 'owner', password })
  const { code } = await team.account('invite', { name: '协作者', role: 'member' })
  await other.account('join', { login: 'editor', password, code })
  return { ...team, other, uid: (await other.state()).account.uid }
}

test('two accounts merge separate edits, preserve conflicting text and isolate personal documents', async (t) => {
  const { act, request, other, state } = await paired(t)
  const id = await act('doc', { title: '协作文档', body: '小组\n第一行\n末行', folder: '原始' })
  const a = (payload = {}) => request('live', { id, client: 'aaa', ...payload })
  const b = (payload = {}) => other.request('live', { id, client: 'bbb', ...payload })
  const first = await a({ revision: 1, body: '新增\n小组\n第一行\n末行' })
  assert.equal(first.revision, 2)
  const second = await b({ revision: 1, body: '小组\n第一行\n末行\n后记  ', cursor: 3 })
  assert.equal(second.peers.length, 1)
  assert.equal(second.body, '新增\n小组\n第一行\n末行\n后记  ')
  const latest = await a({ revision: 3, body: '首行' + second.body })
  const conflict = await b({ revision: 3, body: '导言' + second.body })
  assert.equal(conflict.conflict, true)
  assert.equal(conflict.body, latest.body)
  assert.equal((await state()).docs[0].history.length, 3)
  await b({ leave: true })
  assert.equal((await a()).peers.length, 0)
  await act('docFolder', { folder: '原始', next: '团队', ids: [id], revisions: { [id]: 3 } }, 400)
  await act('docFolder', { folder: '原始', next: '团队', ids: [id], revisions: { [id]: 4 } })
  assert.equal((await other.state()).docs[0].folder, '团队')
  const personal = await other.act('doc', { title: '个人草稿', personal: true, body: '仅我可见' })
  assert.ok(!(await state()).docs.find((x) => x.id === personal))
  await request('live', { id: personal, client: 'aaa' }, 400)
  await act('doc', { id: personal, revision: 1, title: '误改', body: '内容' }, 400)
  await act('issue', { title: '不共享', documents: [personal] }, 400)
  await other.act('issue', { title: '不共享', documents: [personal] }, 400)
})

test('Agent permissions cover nested squads, saved shortcuts, archive and automatic selection', async (t) => {
  const { act, other, uid, state } = await paired(t)
  const id = await other.act('issue', { title: '任务评估', intent: '确认审查结论' })
  const shortcut = await act('shortcut', {
    name: '请求评估',
    body: '请提出建议',
    team: true,
    target: 'delivery',
  })
  await act('shortcut', { name: '私人模板', body: '我的备注' })
  assert.equal((await other.state()).shortcuts.length, 1)
  await act('accessAgent', { id: 'qa', access: 'private' })
  await other.act('dispatch', { id, target: 'qa' }, 400)
  await other.act('useShortcut', { id, shortcut }, 400)
  assert.equal((await state()).cases[0].comments.length, 0)
  await act('accessAgent', { id: 'qa', access: 'selected', allow: [uid] })
  await other.act('useShortcut', { id, shortcut })
  await act('accessAgent', { id: 'qa', op: 'archive' })
  assert.equal((await state()).runs[0].status, 'cancelled')
  await other.act('dispatch', { id, target: 'delivery' }, 400)
  await act('create', { title: '整理会议', text: '小王：周四我负责完成测试。' })
  assert.ok(!(await state()).runs[0].roster.some((x) => x.id === 'qa'))
  await act('accessAgent', { id: 'qa', op: 'restore' })
  assert.ok((await other.state()).agents.find((a) => a.id === 'qa').canRun)
  await other.act('accessAgent', { id: 'qa', access: 'team' }, 400)
})

test('bulk undo, stale edit protection, duplicate reference and recycling', async (t) => {
  const { act, state, other } = await paired(t)
  const one = await act('issue', { title: '原任务' }),
    two = await act('issue', { title: '重复任务' })
  await act('bulk', { ids: [one, two], fields: { priority: '紧急' } })
  const undo = (await state()).undo
  await other.act('undoChange', undo, 400)
  await act('undoChange', undo)
  assert.ok((await state()).cases.every((x) => x.priority === '普通'))
  await act('change', { id: one, fields: { priority: '高' } })
  await other.act('change', { id: one, fields: { label: '收到' } })
  await act('undoChange', (await state()).undo, 400)
  await act('duplicate', { id: two, other: one })
  await act('discard', { id: one }, 400)
  await act('duplicate', { id: two, clear: true })
  await act('discard', { id: one })
  assert.ok((await state()).cases.find((x) => x.id === one).trashed)
  await act('discard', { id: one, restore: true })
  assert.ok(!(await state()).cases.find((x) => x.id === one).archived)
})

test('split grounded results with dependencies and resume local dispatch exactly once', async (t) => {
  const { act, state } = await boot(t)
  const id = await act('issue', {
    title: '规划',
    intent: '先准备清单\n然后验证数据',
    assignee: 'qa',
    dispatch: true,
  })
  const parent = await until(async () =>
    (await state()).cases.find((x) => x.id === id && x.cards?.length),
  )
  const cards = parent.cards.slice(0, 2).map((c) => c.id)
  assert.equal(cards.length, 2)
  await act('settings', { workspace: '合聚变', person: '示例', autoDispatch: true })
  const child = await act('split', { id, cards, assignee: 'qa', chain: true })
  await act('split', { id, cards }, 400)
  const second = (await state()).cases.find((x) => x.id === child)
  assert.ok(!second.current && second.basis.refs.length)
  await act('change', { id: second.depends[0], fields: { status: 'done' } })
  await act('change', { id: second.depends[0], fields: { priority: '高' } })
  assert.equal((await state()).runs.filter((x) => x.caseId === child).length, 1)
  await act('resumeDependency', { id: child }, 400)
})

test('GoA checks versioned KB and document evidence, preserves dissent and requires human sign-off', async (t) => {
  const { state, act } = await boot(t)
  const note = await act('note', {
    title: '交付管理',
    kind: 'method',
    body: '请核对项目范围。\n验收人：林工\n交付日期：周四',
  })
  const doc = await act('doc', {
    title: '甲方验收流程',
    body: '关于归档资料的格式\n验收人：张工\n检查人员签到',
  })
  const id = await act('issue', {
    title: '整理交付承诺',
    intent: '验收人：林工\n交付日期：周五\n关键假设是签约成功，决定提前上线。',
    assignee: 'graph',
    documents: [doc],
    links: [note],
    dispatch: true,
  })
  const r = await until(async () => {
    const r = (await state()).runs[0]
    return r?.status === 'done' && r
  })
  assert.ok(r.result.topology)
  assert.equal(r.result.evidence.length, 2)
  assert.equal(r.result.evidence.find((x) => x.kind === 'doc').line, 2)
  const task = (await state()).cases.find((x) => x.id === id)
  const reviews = task.cards.filter((x) => x.type === 'review')
  assert.ok(reviews.some((x) => x.evidence?.id === doc && x.evidence.line === 2))
  assert.ok(reviews.some((x) => x.evidence?.id === note && x.evidence.line === 3))
  assert.ok(reviews.some((x) => x.detail.includes('关键假设')))
  await act('change', { id, fields: { status: 'done' } }, 400)
  assert.equal((await state()).notes.filter((n) => n.state === 'active' && n.kind !== 'quote').length, 1)
  for (const x of reviews)
    await act('decide', { id, card: x.id, answer: '已核对原话，保留不同适用范围。' })
  await act('change', { id, fields: { status: 'done' } })
  assert.equal((await state()).cases[0].decisions.length, reviews.length)
})
test('a document changed during execution blocks stale results, then a new dispatch succeeds', async (t) => {
  const { act, state } = await boot(t)
  const doc = await act('doc', { title: '验收要求', body: '需要核对版本' })
  const id = await act('issue', {
    title: '检查验收',
    intent: '核对版本',
    assignee: 'graph',
    documents: [doc],
    dispatch: true,
  })
  await until(async () => (await state()).runs[0]?.steps.some((x) => x.phase === 'draft'))
  await act('doc', { id: doc, revision: 1, title: '验收要求', body: '需要核对签字' })
  await until(async () => (await state()).runs[0]?.status === 'failed')
  assert.equal((await state()).cases[0].cards, undefined)
  assert.equal((await state()).notes.length, 0)
  await act('dispatch', { id })
  await until(async () => (await state()).runs[0]?.status === 'done')
  assert.equal((await state()).runs[0].docs[0].revision, 2)
})

test('revoking a granted Agent or demoting its requester cancels a job and blocks stale completion', async (t) => {
  const { act, account, other, state, uid } = await paired(t)
  const id = await other.act('issue', { title: '授权复核', assignee: 'graph', dispatch: true })
  await act('accessAgent', { id: 'plan', access: 'private' })
  assert.equal((await state()).runs[0].status, 'cancelled')
  await other.act('retryRun', { id, run: (await state()).runs[0].id }, 400)
  await act('accessAgent', { id: 'plan', access: 'selected', allow: [uid] })
  const retry = await other.act('retryRun', { id, run: (await state()).runs[0].id })
  await account('role', { id: uid, role: 'guest' })
  await delay(900)
  const d = await state()
  assert.equal(d.runs.find((r) => r.id === retry).status, 'cancelled')
  assert.ok(!d.cases[0].cards?.length)
})

test('an owner can preview only task snapshots locally, with a separate lifetime and no scripts', async (t) => {
  const { act, other, request } = await paired(t)
  const id = await act('issue', { title: '本机预览' })
  const html = '<h1>初始内容</h1><script>document.body.remove()</script>'
  await act('file', { id, name: '预览.html', body: html })
  await other.request('preview', { id, op: 'start' }, 403)
  const start = await request('preview', { id, op: 'start' })
  const res = await fetch(start.url)
  assert.match(res.headers.get('content-security-policy'), /sandbox;/)
  assert.equal(await res.text(), html)
  await act('file', { id, name: '预览.html', body: '新内容', base: 1 })
  assert.equal(await (await fetch(start.url)).text(), html)
  assert.equal((await fetch(new URL('/api/state', start.url))).status, 404)
  const next = await request('preview', { id, op: 'restart' })
  assert.equal(await (await fetch(next.url)).text(), '新内容')
  assert.ok(next.logs.length >= 3)
  const ended = await request('preview', { id, op: 'stop' })
  assert.ok(!ended.url)
  await assert.rejects(fetch(next.url))
})
