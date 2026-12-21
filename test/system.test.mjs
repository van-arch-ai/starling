import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { start } from '../server.mjs'
import { sample, followUp, agents } from '../app/seed.mjs'
import { analyze, graph } from '../app/goa.mjs'
import { messages } from '../app/rules.mjs'

process.env.STARLING_SHARED_KB = '0'
const demo = {
  ...sample,
  sources: messages(sample.text),
  knowledge: [],
  agents,
  engine: 'local',
  pooling: 'mean',
}
test('sample: receipt only affects the first promise', async () => {
  const a = await analyze(demo, () => {})
  assert.deepEqual(
    a.cards.map((x) => x.type),
    ['commit', 'review', 'expect'],
  )
  assert.deepEqual(a.cards[0].refs, ['M2', 'M5'])
  assert.ok(a.cards[1].refs.includes('M4'))
  const b = await analyze({ ...demo, sources: messages(sample.text + '\n' + followUp) }, () => {})
  assert.deepEqual(
    b.cards.map((x) => x.type),
    ['received', 'review', 'expect'],
  )
  const amb = await analyze(
    { ...demo, sources: messages(sample.text + '\n客户群 · 客户：收到了。') },
    () => {},
  )
  assert.equal(amb.cards[0].type, 'commit')
  const revoked = await analyze(
    { ...demo, sources: messages(sample.text + '\n' + followUp + '\n客户：收到的是旧版。') },
    () => {},
  )
  assert.equal(revoked.cards[0].type, 'review')
  assert.ok(revoked.cards[0].refs.includes('M7'))
})
test('real graph validates rows, two directions and score threshold', () => {
  const g = graph({ a: { b: 0.8, c: 0.2 }, b: { a: 0.7, c: 0.3 }, c: { a: 0.6, b: 0.4 } })
  assert.deepEqual(g.ranked, ['a', 'b', 'c'])
  assert.ok(Math.abs(g.forward.c[0].weight - 0.52) < 1e-8)
  assert.ok(Math.abs(g.reverse.a[0].weight - 5 / 17) < 1e-8)
  assert.throws(() => graph({ a: { a: 1 }, b: { a: 1 } }))
  assert.throws(() => graph({ a: { b: -1 }, b: { a: 1 } }))
  assert.deepEqual(
    graph({ a: { b: 0.99, c: 0.01 }, b: { a: 0.99, c: 0.01 }, c: { a: 0.7, b: 0.3 } }).ranked,
    ['a', 'b'],
  )
})
test('Max retains a dissenting finding from a pruned member, and rejects fabricated refs', async () => {
  const team = ['scope', 'proof', 'doubt']
  const ask = async (text, a) => {
    if (text.includes('给每份回答评分'))
      return {
        scores: {
          scope: { proof: 0.99, doubt: 0.01 },
          proof: { scope: 0.99, doubt: 0.01 },
          doubt: { scope: 0.5, proof: 0.5 },
        }[a.id],
      }
    return {
      cards: [
        {
          title: '点',
          detail: '说法',
          type: a.id === 'doubt' ? 'review' : 'fact',
          refs: [a.id === 'doubt' ? 'M4' : 'M1'],
        },
      ],
    }
  }
  const out = await analyze({ ...demo, engine: 'chat', members: team, pooling: 'max' }, () => {}, ask)
  assert.equal(out.topology.ranked.length, 2)
  assert.ok(out.cards.some((x) => x.type === 'review' && x.refs.includes('M4')))
  await assert.rejects(
    analyze(
      { ...demo, engine: 'chat', members: ['scope'] },
      () => {},
      async () => ({ cards: [{ title: '点', detail: '说法', type: 'fact', refs: ['M999'] }] }),
    ),
    /引用/,
  )
})
test('HTTP, child daemon, local KB and SQLite', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'starling-e2e-'))
  let service
  const prompts = []
  const mock = createServer(async (req, res) => {
    let buf = ''
    for await (const part of req) buf += part.toString()
    const input = JSON.parse(buf).messages[0].content
    prompts.push(input)
    const args = JSON.parse(input.split('\n').at(-1))
    const answer = args.agents
      ? { ids: ['scope', 'proof', 'doubt'] }
      : args.回答 && !args.权重 && !args.材料
        ? { scores: Object.fromEntries(Object.keys(args.回答).map((id) => [id, 0.5])) }
        : {
            cards: [{ title: '本地替身响应', type: 'fact', detail: '确认材料', refs: ['M1'] }],
            lesson: { title: '参考做法', detail: '核对范围', refs: ['M1'] },
          }
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }))
  })
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  process.env.STARLING_MODEL_URL = 'http://127.0.0.1:' + mock.address().port + '/chat/completions'
  process.env.STARLING_MODEL = 'local-fixture'
  process.env.STARLING_MODEL_KEY = 'fixture-key'
  t.after(async () => {
    await service?.close()
    mock.close()
    mock.closeAllConnections()
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  })
  const boot = async () => {
    service = await start({ dir, empty: true, port: 0 })
  }
  await boot()
  const json = async (route, body, expected = 200) => {
    const res = await fetch(
      service.origin + '/api/' + route,
      body
        ? {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-starling': '1' },
            body: JSON.stringify(body),
          }
        : {},
    )
    const value = await res.json()
    assert.equal(res.status, expected, JSON.stringify(value).slice(0, 200))
    return value
  }
  const state = () => json('state')
  const act = (action, p = {}, code) => json('action', { action, ...p }, code)
  async function settled() {
    for (let i = 0; i < 160; i++) {
      const s = await state()
      if (s.runs.every((r) => !['queued', 'running'].includes(r.status))) return s
      await delay(100)
    }
    throw Error('did not finish')
  }
  await t.test('same origin, no arbitrary static files, no model without permission', async () => {
    const f = await fetch(service.origin + '/api/state', {
      headers: { origin: 'https://example.invalid' },
    })
    assert.equal(f.status, 403)
    assert.equal((await fetch(service.origin + '/.starling/starling.sqlite')).status, 404)
    await act('create', { ...sample, engine: 'chat' }, 400)
    assert.equal((await state()).cases.length, 0)
  })
  const { id } = await act('create', sample)
  let s = await settled()
  await t.test('automatic quotes are reversible, a conflict cannot be closed silently', async () => {
    assert.equal(s.runs[0].status, 'done', s.runs[0].error)
    assert.equal(s.cases[0].status, 'review')
    const n = s.notes[0]
    assert.equal(n.kind, 'quote')
    assert.equal(s.notes.length, 5)
    await act('status', { id, status: 'done' }, 400)
    await act('knowledge', { op: 'revoke', note: n.id, revision: 1 })
    await act('knowledge', { op: 'publish', note: n.id, revision: 1 }, 400)
    await act('knowledge', { op: 'undo', note: n.id, revision: 2 })
    const review = s.cases[0].cards.find((c) => c.type === 'review')
    await act('decide', { id, card: review.id, answer: '以书面纪要为准。' })
    await act('append', { id, text: followUp })
    s = await settled()
    assert.equal(s.notes.length, 6)
    assert.equal(s.cases[0].cards[0].type, 'received')
    assert.equal(s.cases[0].cards[1].resolution.answer, '以书面纪要为准。')
  })
  const { id: note } = await act('note', {
    id,
    title: '交付对象与核对经验',
    body: '对照接收方 qwertysafe',
    kind: 'method',
    draft: true,
  })
  await t.test('no draft recall, enforced revision and rollback of the search view', async () => {
    const lookup = () => json('search', { q: 'qwertysafe' })
    assert.equal((await lookup()).length, 0)
    await act('knowledge', { note, revision: 1, op: 'publish' })
    assert.equal((await lookup())[0].note, note)
    await act('knowledge', { note, revision: 2, op: 'revoke' })
    assert.equal((await lookup()).length, 0)
    await act('knowledge', { note, revision: 3, op: 'undo' })
    assert.equal((await lookup())[0].note, note)
  })
  await t.test('queue, cancellation and restart preserve decisions', async () => {
    await act('run', { id })
    await act('stop', { id })
    await act('run', { id, mode: 'single' })
    s = await settled()
    assert.equal(s.runs[0].status, 'done')
    assert.equal(s.runs[1].status, 'cancelled')
    await service.close()
    await boot()
    s = await state()
    assert.equal(s.cases[0].decisions.length, 1)
    assert.equal(s.notes.find((n) => n.id === note).state, 'active')
  })
  await t.test('full model pipeline via local fixture: 12 calls, explicit knowledge only', async () => {
    await act('run', {
      id,
      engine: 'chat',
      approve: true,
      pooling: 'mean',
      knowledge: [{ id: note, revision: 4 }],
    })
    s = await settled()
    assert.equal(s.runs[0].status, 'done', s.runs[0].error)
    assert.equal(prompts.length, 12)
    assert.equal(s.runs[0].result.calls, 12)
    assert.equal(s.runs[0].result.suggestion.title, '参考做法')
    assert.ok(prompts.some((p) => p.includes('qwertysafe')))
    assert.ok(prompts.some((p) => p.includes('反向反馈')))
    assert.ok(!JSON.stringify(s).includes('fixture-key'))
    await act('run', { id, mode: 'single', engine: 'chat', approve: true })
    await settled()
    assert.ok(!prompts.at(-1).includes('qwertysafe'))
  })
})
