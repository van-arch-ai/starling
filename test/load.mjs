import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { start } from '../server.mjs'

process.env.STARLING_SHARED_KB = '0'
const dir = await mkdtemp(join(tmpdir(), 'starling-load-'))
const app = await start({ port: 0, dir, empty: true })
const stats = {}
async function request(type, p) {
  const before = performance.now()
  const res = await fetch(
    app.origin + '/api/' + (p ? 'action' : 'state'),
    p
      ? {
          method: 'POST',
          headers: { 'X-Starling': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify(p),
        }
      : {},
  )
  const value = await res.json()
  assert.ok(res.ok, value.error)
  if (type) (stats[type] ??= []).push(performance.now() - before)
  return value
}
async function batch(n, size, task) {
  const all = []
  for (let i = 0; i < n; i += size)
    all.push(...(await Promise.all(Array.from({ length: Math.min(n - i, size) }, (_, j) => task(i + j)))))
  return all
}
try {
  const created = await batch(200, 10, (i) =>
    request('create', { action: 'issue', title: '提炼团队承诺 ' + i, intent: '整理测试条目，周五提交' }),
  )
  assert.equal(new Set(created.map((x) => x.id)).size, 200)
  await batch(60, 10, async () => assert.equal((await request('state')).cases.length, 200))
  const since = performance.now()
  const jobs = await batch(12, 6, (i) =>
    request('enqueue', { action: 'dispatch', id: created[i].id, target: i % 3 ? 'qa' : 'graph' }),
  )
  let latest
  do {
    await delay(250)
    latest = await request()
    assert.ok(performance.now() - since < 60000)
  } while (latest.runs.some((r) => ['queued', 'running'].includes(r.status)))
  assert.equal(latest.runs.length, jobs.length)
  assert.ok(latest.runs.every((r) => r.status === 'done'))
  assert.equal(latest.cases.filter((c) => c.cards?.length).length, 12)
  const report = { jobs: 12, finishedMs: Math.round(performance.now() - since) }
  for (const [k, samples] of Object.entries(stats)) {
    samples.sort((a, b) => a - b)
    report[k] = {
      count: samples.length,
      p50Ms: Math.ceil(samples[Math.ceil(samples.length * 0.5) - 1]),
      p95Ms: Math.ceil(samples[Math.ceil(samples.length * 0.95) - 1]),
    }
  }
  console.log('BENCH', JSON.stringify(report))
} finally {
  await app.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
}
