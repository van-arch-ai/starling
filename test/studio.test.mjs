import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { start } from '../server.mjs'
import { openWorkspace } from '../app/workspace.mjs'
import { DatabaseSync } from 'node:sqlite'
import { agents } from '../app/seed.mjs'
async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'starling-studio-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}
test('v1 migration preserves a user project, notes and case numbers without injecting examples', async (t) => {
  const dir = await temporary(t)
  const db = new DatabaseSync(join(dir, 'starling.sqlite'))
  const raw = {
    cases: [
      {
        id: 'ST-1',
        title: '独立项目',
        project: 'test',
        owner: '我',
        history: [],
        sources: [],
        decisions: [],
      },
    ],
    projects: ['test'],
    version: 41,
    agents,
    person: '我',
    runs: [],
    notes: [{ id: 'N', body: '保留' }],
  }
  db.exec('CREATE TABLE app(id INTEGER PRIMARY KEY,body TEXT NOT NULL)')
  db.prepare('INSERT INTO app VALUES(1,?)').run(JSON.stringify(raw))
  db.close()
  const w = openWorkspace(dir, ['local'])
  try {
    assert.equal(w.data.schema, 2)
    assert.equal(w.data.cases.length, 1)
    assert.equal(w.data.notes[0].body, '保留')
    assert.equal(w.update({ action: 'issue', title: '测试', project: 'test' }), 'ST-2')
  } finally {
    w.close()
  }
})
test('bulk rollback, stale edits, schedules and required human review', async (t) => {
  const dir = await temporary(t)
  const w = openWorkspace(dir, ['local'], { empty: true })
  try {
    const id = w.update({ action: 'issue', title: '任务' })
    assert.throws(() => w.update({ action: 'bulk', ids: [id, 'x'], fields: { priority: '紧急' } }))
    assert.equal(w.item(id).priority, '普通')
    assert.throws(() => w.update({ action: 'change', id, fields: { title: '旧内容' }, updated: '2025' }))
    const timer = w.update({
      action: 'timer',
      title: '检查',
      intent: '核实缺口',
      minutes: 10,
      assignee: 'graph',
    })
    w.update({ action: 'tick', id: timer, scheduled: true })
    assert.equal(w.data.cases.length, 1)
    w.data.timers[0].next = '2000'
    w.update({ action: 'tick', id: timer, scheduled: true })
    w.update({ action: 'tick', id: timer, scheduled: true })
    assert.equal(w.data.cases.length, 2)
    assert.equal(w.data.runs[0].engine, 'local')
    w.update({ action: 'stop', id: 'ST-2' })
    w.update({ action: 'toggle', id: timer })
    w.update({ action: 'tick', id: timer, scheduled: true })
    assert.equal(w.data.cases.length, 2)
    assert.throws(() => w.update({ action: 'file', id, name: '../outside.txt', body: 'x' }))
  } finally {
    w.close()
  }
})
test('workbench HTTP integration against isolated model and KBClient endpoints', async (t) => {
  const dir = await temporary(t)
  const log = [],
    prompts = []
  const mock = createServer(async (req, res) => {
    let buf = ''
    req.setEncoding('utf8')
    for await (const part of req) buf += part
    const payload = buf ? JSON.parse(buf) : {}
    if (req.url === '/model') {
      const prompt = payload.messages[0].content
      const input = JSON.parse(prompt.split('\n').at(-1))
      prompts.push(prompt)
      let r = {
        cards: [{ title: '交付', detail: '建议更正文件', type: 'fact', refs: ['M1'] }],
        lesson: { title: '经验', detail: '保留原始样本', refs: ['M1'] },
        fileBody: 'export const value = 2\n',
      }
      if (prompt.includes('选择最合适的三位')) r = { ids: ['plan', 'build', 'qa'] }
      if (prompt.includes('请给每位成员分工'))
        r = { plan: Object.fromEntries(input.成员.map(([id, role]) => [id, role])) }
      if (prompt.includes('给每份回答评分'))
        r = { scores: Object.fromEntries(Object.keys(input.回答).map((id) => [id, 0.5])) }
      return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(r) } }] }))
    }
    log.push([req.url, payload])
    if (req.headers.authorization !== 'Bearer test-library-key') {
      res.writeHead(403)
      return res.end('{}')
    }
    const reply = (data) => res.end(JSON.stringify({ success: true, data }))
    if (req.url.startsWith('/v1/entries')) return reply({ entries: [{ key: 'demo', text: '远端条目' }] })
    if (req.url.startsWith('/v1/pages'))
      return reply({ markdown: '版本正文', version: { version_no: 8 } })
    if (req.url === '/v1/health') return reply({ status: 'ok' })
    if (req.url === '/v1/search') return reply({ session_id: 'x', items: [{ cite_as: 'S1' }] })
    if (req.url === '/v1/read')
      return reply({ complete: true, items: [{ title: '来源', body: '合成材料', source_id: 's1' }] })
    if (req.url === '/v1/propose') {
      if (payload.pages[0].base_version_no !== 8) {
        res.writeHead(409)
        return res.end('{}')
      }
      return reply({ pages: [{ path: 'topics/guide.md', changed: true, status: 'ok' }] })
    }
    res.writeHead(404)
    res.end('{}')
  })
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  const host = 'http://127.0.0.1:' + mock.address().port
  Object.assign(process.env, {
    STARLING_MODEL_URL: host + '/model',
    STARLING_MODEL: 'fixture',
    STARLING_MODEL_KEY: 'test-model-key',
    STARLING_SHARED_KB: '0',
    KBCLIENT_CONFIG: join(dir, 'config.json'),
    KBCLIENT_ENV_FILE: join(dir, '.env'),
    KB_WORKSPACE: 'demo',
    KB_TOKEN: 'test-library-key',
    KB_URL: host,
    KBCLIENT_ALLOW_WRITE: '0',
  })
  await writeFile(process.env.KBCLIENT_CONFIG, '{}')
  await writeFile(process.env.KBCLIENT_ENV_FILE, '')
  const server = await start({ dir, port: 0, empty: true })
  async function json(endpoint, p, status = 200) {
    const res = await fetch(
      server.origin + '/api/' + endpoint,
      p
        ? {
            method: 'POST',
            headers: { 'x-starling': '1', 'content-type': 'application/json' },
            body: JSON.stringify(p),
          }
        : {},
    )
    const body = await res.json()
    assert.equal(res.status, status, JSON.stringify(body).slice(0, 150))
    return body
  }
  const act = async (action, p = {}, code) => (await json('action', { action, ...p }, code)).id
  const kb = (op, p = {}, code) => json('kb', { op, ...p }, code)
  const settled = async () => {
    for (let i = 0; i < 100; i++) {
      const state = await json('state')
      if (state.runs.length && state.runs.every((r) => !['running', 'queued'].includes(r.status)))
        return state
      await delay(80)
    }
    throw Error('timeout')
  }
  try {
    const note = await act('note', { title: '指南', body: 'synthetic-reference', kind: 'method' })
    await t.test(
      'shared KB is opt-in and scoped, read and propose respect write settings and version',
      async () => {
        assert.equal(log.length, 0)
        assert.equal((await kb('connect')).write, false)
        assert.equal((await kb('entries'))[0].text, '远端条目')
        assert.ok(log[0][0].includes('workspace_id=demo'))
        assert.equal((await kb('page', { type: 'topic', name: 'guide' })).version, 8)
        assert.equal((await json('search', { q: 'word', remote: true }))[0].body, '合成材料')
        assert.equal(log.find((x) => x[0] === '/v1/read')[1].session_id, 'x')
        const p = { note, revision: 1, confirm: true, type: 'topic', name: 'guide', base: 8 }
        await kb('propose', p, 400)
        assert.equal(
          log.some((x) => x[0] === '/v1/propose'),
          false,
        )
        await writeFile(process.env.KBCLIENT_CONFIG, '{"allow_write":true}')
        assert.equal((await kb('connect')).write, true)
        await kb('propose', { ...p, confirm: false }, 400)
        await kb('propose', { ...p, revision: 0 }, 400)
        assert.match((await kb('propose', { ...p, base: 7 }, 400)).error, /版本/)
        assert.equal((await kb('propose', p)).pages[0].changed, true)
        const req = log.at(-1)[1]
        assert.equal(req.workspace_id, 'demo')
        assert.equal(req.sources.length, 1)
        assert.equal(req.sources[0].content, 'synthetic-reference')
        assert.ok(Array.isArray(req.pages[0].notes))
        const snap = { type: 'topic', name: 'guide', version: 8, confirm: true }
        await kb('snapshot', { ...snap, version: 7 }, 409)
        await kb('snapshot', { ...snap, confirm: false }, 409)
        const captured = await kb('snapshot', snap)
        assert.equal((await kb('snapshot', snap)).id, captured.id)
        const stored = (await json('state')).notes.find((n) => n.id === captured.id)
        assert.equal(stored.state, 'pending')
        assert.equal(stored.remote.version, 8)
        assert.equal((await kb('compare', { note: stored.id, revision: 1 })).body, '版本正文')
        await kb('disconnect')
        await kb('entries', {}, 400)
      },
    )
    const squad = await act('squad', {
      name: '评估',
      members: ['plan', 'build', 'qa', 'design'],
      desc: '复核',
      mode: 'squad',
      limit: '3',
      library: [note],
    })
    const id = await act('issue', { title: '修改文件', assignee: squad })
    await act('file', { id, name: 'example.ts', body: 'export const value = 1\n' })
    await t.test(
      'GoA Top-3 from 4, explicit knowledge permissions, two directions, file review and guarded revision',
      async () => {
        await act('dispatch', { id, engine: 'chat' }, 400)
        assert.equal(prompts.length, 0)
        await act('dispatch', {
          id,
          engine: 'chat',
          approve: true,
          knowledge: [{ id: note, revision: 1 }],
        })
        const s = await settled(),
          r = s.runs[0]
        assert.equal(r.status, 'done', r.error)
        assert.equal(r.result.calls, 12)
        assert.equal(r.result.selection.pool.length, 4)
        assert.equal(r.result.topology.ranked.length, 3)
        assert.ok(prompts.some((p) => p.includes('synthetic-reference')))
        assert.equal(r.related[0].id, note)
        assert.equal(s.notes.find((n) => n.id === r.candidate).state, 'pending')
        assert.equal(s.cases[0].file.version, 1)
        assert.ok(r.fileChange)
        await act('fileReview', { id, run: r.id, accept: true })
        await act('fileReview', { id, run: r.id, accept: true }, 400)
        const f = (await json('state')).cases[0].file
        assert.equal(f.version, 2)
        assert.match(f.body, /2/)
        assert.match(f.history[0].body, /1/)
        assert.doesNotMatch(JSON.stringify(s), /test-(model|library)-key/)
      },
    )
    await t.test('leader mode delegates and consolidates without peer scoring', async () => {
      await act('dispatch', { id, target: 'delivery', engine: 'chat', approve: true, knowledge: [] })
      const r = (await settled()).runs[0]
      assert.equal(r.status, 'done', r.error)
      assert.equal(r.result.calls, 5)
      assert.ok(r.result.plan)
      assert.equal(r.result.topology, undefined)
      assert.equal(r.related.length, 0)
    })
    await t.test('agent-linked knowledge used by local daemon, revoked content disappears', async () => {
      await act('dispatch', { id })
      const r = (await settled()).runs[0]
      assert.ok(r.result.cards.some((c) => c.type === 'knowledge' && c.detail === 'synthetic-reference'))
      await act('knowledge', { note, revision: 1, op: 'revoke' })
      await act('dispatch', { id })
      const next = (await settled()).runs[0]
      assert.equal(next.related.length, 0)
    })
  } finally {
    await server.close()
    mock.close()
    mock.closeAllConnections()
  }
})
