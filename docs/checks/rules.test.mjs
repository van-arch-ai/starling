// Executable examples for the design notes. All judgments and scores are fixtures.
import { test } from 'node:test'
import assert from 'node:assert/strict'

const decision = (change) => {
  if (change.authorized !== true) return 'block'
  if (
    change.conflict !== false ||
    change.criticalAssumption !== false ||
    change.broadensAccess !== false ||
    change.complete !== true
  )
    return 'human'
  return change.verified === true && change.reversible === true ? 'auto' : 'human'
}
const quote = {
  authorized: true,
  conflict: false,
  criticalAssumption: false,
  broadensAccess: false,
  complete: true,
  verified: true,
  reversible: true,
}

test('M2 的逐字引用可以自动建立，发布动作需独立证明可逆', () => {
  assert.equal(decision(quote), 'auto')
  for (const verified of [true, false, undefined]) {
    for (const reversible of [true, false, undefined]) {
      assert.equal(
        decision({ ...quote, verified, reversible }),
        verified && reversible ? 'auto' : 'human',
      )
    }
  }
})
test('冲突、关键假设和可见范围变化优先交人，未知权限阻止执行', () => {
  for (const key of ['conflict', 'criticalAssumption', 'broadensAccess']) {
    assert.equal(decision({ ...quote, [key]: true }), 'human')
    assert.equal(decision({ ...quote, [key]: undefined }), 'human')
  }
  assert.equal(decision({ ...quote, complete: false }), 'human')
  assert.equal(decision({ ...quote, authorized: false, conflict: true }), 'block')
  assert.equal(decision({ ...quote, authorized: undefined }), 'block')
})

function plan(rows, objections = [], threshold = 0.05) {
  const ids = Object.keys(rows)
  // Only objections already cleared for this audience can enter this fixture.
  const unresolved = [...new Set(objections)]
  if (ids.length < 3) return { fallback: true, unresolved }
  const scores = Object.fromEntries(ids.map((id) => [id, 0]))
  for (const [id, row] of Object.entries(rows)) {
    assert.deepEqual(Object.keys(row).sort(), ids.filter((other) => other !== id).sort())
    let total = 0
    for (const [peer, score] of Object.entries(row)) {
      assert.ok(Number.isFinite(score) && score >= 0 && score <= 1)
      scores[peer] += score
      total += score
    }
    assert.ok(Math.abs(total - 1) < 1e-9)
  }
  const ranked = ids
    .filter((id) => scores[id] >= threshold)
    .sort((a, b) => scores[b] - scores[a] || a.localeCompare(b, 'en'))
  function incoming(order) {
    return Object.fromEntries(
      order.map((id, i) => {
        const peers = order.slice(0, i)
        const denominator = peers.reduce((sum, peer) => sum + scores[peer], 0)
        return [id, Object.fromEntries(peers.map((peer) => [peer, scores[peer] / denominator]))]
      }),
    )
  }
  return {
    ranked,
    scores,
    forward: incoming(ranked),
    reverse: incoming([...ranked].reverse()),
    unresolved,
  }
}

const ratings = { A: { B: 0.8, C: 0.2 }, B: { A: 0.7, C: 0.3 }, C: { A: 0.6, B: 0.4 } }
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9)

test('三人互评的列和、正向权重和反向权重符合手算结果', () => {
  const graph = plan(ratings)
  assert.deepEqual(graph.ranked, ['A', 'B', 'C'])
  near(graph.scores.A, 1.3)
  near(graph.scores.B, 1.2)
  near(graph.scores.C, 0.5)
  assert.deepEqual(graph.forward.A, {})
  assert.deepEqual(graph.forward.B, { A: 1 })
  near(graph.forward.C.A, 0.52)
  near(graph.forward.C.B, 0.48)
  assert.deepEqual(graph.reverse.C, {})
  assert.deepEqual(graph.reverse.B, { C: 1 })
  near(graph.reverse.A.B, 12 / 17)
  near(graph.reverse.A.C, 5 / 17)
})
test('剪枝不移除 M4，重复转述不增加证据数量，冲突交人', () => {
  const graph = plan({ A: { B: 0.99, C: 0.01 }, B: { A: 0.98, C: 0.02 }, C: ratings.C }, ['M4', 'M4'])
  near(graph.scores.A, 1.58)
  near(graph.scores.B, 1.39)
  near(graph.scores.C, 0.03)
  assert.deepEqual(graph.ranked, ['A', 'B'])
  assert.deepEqual(graph.unresolved, ['M4'])
  assert.equal(decision({ ...quote, conflict: graph.unresolved.length > 0 }), 'human')
})
test('阈值上的节点保留，禁止自评、负分与行和错误，双人降级', () => {
  assert.ok(plan({ ...ratings, A: { B: 0.95, C: 0.05 }, B: { A: 1, C: 0 } }).ranked.includes('C'))
  for (const A of [
    { A: 0.5, B: 0.5 },
    { B: 1.1, C: -0.1 },
    { B: 0.1, C: 0.2 },
  ]) {
    assert.throws(() => plan({ ...ratings, A }))
  }
  assert.equal(plan({ A: { B: 1 }, B: { A: 1 } }).fallback, true)
})
