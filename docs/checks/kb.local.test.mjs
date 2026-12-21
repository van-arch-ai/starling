// Run from starling with node --experimental-transform-types --test docs/checks/kb.local.test.mjs
// Use the local KB packages. The copied node_modules may link to another installation.
import { registerHooks } from 'node:module'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { KbClient } from '../../../KBClient/lib/kb-client.js'
import '../../../KBServer/tools/ts-resolve.mjs'

const kbRoot = new URL('../../../KBServer/app/', import.meta.url)
const hooks = registerHooks({
  resolve(name, ctx, next) {
    const match = /^@kbhub\/(knowledge-format|service-kit|model-kit)(?:\/(sections|node))?$/.exec(name)
    if (!match) return next(name, ctx)
    const [, pkg, file = 'index'] = match
    const url = new URL('packages/' + pkg + '/src/' + file + '.ts', kbRoot)
    return { url: url.href, format: 'module-typescript', shortCircuit: true }
  },
})
const load = (path) => import(new URL('services/kb-service/src/' + path + '.ts', kbRoot))
const { createKbServer } = await load('http/server')
const { tokenDirectory } = await load('kb/scope-guard')
const { jsonFilePageStore, contentSha } = await load('store/page-store')
const { referenceFor } = await load('kb/kb-references')
const { isRawSourceUrl } = await load('llm-wiki/personal-wiki-policy')
hooks.deregister()

test('在临时库核对 KBClient 与 KBServer 的协作契约', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'starling-kb-synthetic-'))
  const store = jsonFilePageStore({ root })
  const workspace_id = 'demo'
  const reader = randomUUID(),
    writer = randomUUID()
  const directory = tokenDirectory([
    { token: reader, workspace_id, role: 'reader', scopes: ['kb:read'] },
    { token: writer, workspace_id, role: 'writer', scopes: ['kb:read', 'kb:write'] },
  ])
  const server = createKbServer({
    store,
    directory,
    // Force a deterministic stop after evidence persistence. No model connection.
    modelFactory() {
      throw new Error('synthetic stop before page generation')
    },
  })
  t.after(async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base_url = 'http://127.0.0.1:' + server.address().port
  const read = new KbClient({ base_url, token: reader })
  const write = new KbClient({ base_url, token: writer })
  const source = (name, content) => ({
    url: 'multica://documents/demo/versions/' + name,
    kind: 'document_version',
    title: name,
    content,
    occurred_at: '2026-12-01T00:00:00Z',
  })
  const a = source('cobalt', 'cobalt 蓝组先检查样本')
  const b = source('saffron', 'saffron 黄组整理清单')
  for (const sample of [a, b])
    await store.putSource({
      ...sample,
      workspace_id,
      id: referenceFor(sample.url),
      canonical_url: sample.url,
      content_sha: contentSha(sample.content),
      fetched_at: sample.occurred_at,
      readable: true,
    })
  const batch = {
    task: 'batch',
    workspace_id,
    pages: [{ type: 'topic', name: 'example', notes: ['样本'], base_version_no: 0 }],
    sources: [source('violet', 'violet 虚构材料')],
  }
  await t.test('两次检索的 S1 能指向不同来源，跨会话靠原文键回读', async () => {
    const lookUp = async (sample) => {
      const hit = await read.search({ workspace_id, query: sample.title, limit: 1 })
      assert.equal(hit.items[0].cite_as, 'S1')
      const response = await read.read({ workspace_id, session_id: hit.session_id, ids: ['S1'] })
      assert.equal(response.complete, true)
      const item = response.items[0]
      assert.equal(item.url, sample.url)
      assert.equal(item.body, sample.content)
      const back = await read.readSource({ workspace_id, raw_key: item.source_id })
      assert.equal(back.content, item.body)
      return item.source_id
    }
    const [x, y] = await Promise.all([lookUp(a), lookUp(b)])
    assert.notEqual(x, y)
  })
  await t.test('只读身份不能写入，检索限定当前工作区', async () => {
    await assert.rejects(read.propose(batch), { status: 403 })
    await assert.rejects(read.search({ query: 'cobalt', workspace_id: 'other' }), { status: 403 })
    assert.equal((await store.listSources(workspace_id)).length, 2)
  })
  await t.test('当前 KB 的来源格式规则需要适配新命名空间', () => {
    assert.equal(isRawSourceUrl(a.url), true)
    assert.equal(isRawSourceUrl('starling://documents/demo/versions/cobalt'), false)
  })
  await t.test('版本冲突发生在证据写入之前', async () => {
    await assert.rejects(
      write.propose({ ...batch, pages: [{ ...batch.pages[0], base_version_no: 1 }] }),
      { status: 409, code: 'version_conflict' },
    )
    assert.equal((await store.listSources(workspace_id)).length, 2)
  })
  await t.test('在生成页前模拟中断，已写入的来源仍然存在', async () => {
    await assert.rejects(write.propose(batch), (err) => err.status >= 500)
    const data = await read.readSource({ workspace_id, url: batch.sources[0].url })
    assert.equal(data.content, batch.sources[0].content)
    assert.equal(await store.getPage(workspace_id, 'topics/example.md'), undefined)
  })
  await t.test('共享 KBServer 实例 → 送审 → GoA 核对 → 比较变更 → 复核替换', async () => {
    const { start } = await import('../../server.mjs')
    const app = await start({
      port: 0,
      dir: join(root, 'app'),
      empty: true,
      knowledgeConfig: { base_url, token: reader, workspace_id },
    })
    async function call(path, data, status = 200) {
      const response = await fetch(app.origin + '/api/' + path, {
        method: data ? 'POST' : 'GET',
        headers: { 'X-Starling': '1', 'Content-Type': 'application/json' },
        body: data ? JSON.stringify(data) : undefined,
      })
      const value = await response.json()
      assert.equal(response.status, status, path + ' ' + (data?.op || '') + ' ' + (value.error || ''))
      return value
    }
    const page = { type: 'topic', name: 'review' }
    const writePage = (who) =>
      store.putPage({
        workspace_id,
        path: 'topics/review.md',
        markdown:
          '---\ntype: Topic\ntopic_name: review\ntitle: review\n---\n# review\n\n验收人：' + who + '\n',
        created_by: 'user',
      })
    try {
      await writePage('林工')
      const status = await call('kb', { op: 'connect' })
      assert.equal(status.write, false)
      assert.ok((await call('search', { q: 'cobalt', remote: true })).some((x) => x.title === 'cobalt'))
      const view = await call('kb', { ...page, op: 'page' })
      assert.equal(view.version, 1)
      const snapshot = { ...page, op: 'snapshot', version: 1, confirm: true }
      const first = await call('kb', snapshot)
      assert.ok((await call('kb', snapshot)).existing)
      const use = {
        action: 'issue',
        title: '确认验收人',
        intent: '验收人：李工',
        links: [first.id],
        assignee: 'graph',
        dispatch: true,
      }
      await call('action', use, 400)
      await call('action', { action: 'knowledge', op: 'publish', note: first.id, revision: 1 })
      await call('action', use)
      let c
      for (let i = 0; i < 90; i++) {
        c = (await call('state')).cases[0]
        if (c.cards?.length) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      assert.ok(c.cards.some((x) => x.type === 'review' && x.evidence?.id === first.id))
      await writePage('陈工')
      const compare = await call('kb', { op: 'compare', note: first.id, revision: 2 })
      assert.equal(compare.version, 2)
      await call('kb', snapshot, 409)
      const next = await call('kb', { ...snapshot, version: 2, note: first.id, revision: 2 })
      const publish = { action: 'knowledge', op: 'publish', note: next.id, revision: 1 }
      await call('action', publish, 400)
      await call('action', { ...publish, replace: true, ids: [first.id + '@2'] })
      const state = await call('state')
      const current = (id) => state.notes.find((n) => n.id === id)
      assert.equal(current(first.id).state, 'revoked')
      assert.equal(current(next.id).remote.version, 2)
      await call('kb', { op: 'disconnect' })
      await call('kb', { ...page, op: 'page' }, 400)
    } finally {
      await app.close()
    }
  })
})
