import { randomUUID } from 'node:crypto'
export function makePool(work, fail) {
  const live = new Map()
  work.data.workers.forEach((w) => (w.online = false))
  function check() {
    let dirty = false
    for (const w of work.data.workers)
      if (w.online && Date.now() - w.seen > 30000) {
        w.online = false
        dirty = true
      }
    if (dirty) work.persist()
    for (const [id, l] of live) {
      const r = work.data.runs.find((r) => r.id === id)
      if (!r || r.status !== 'running') {
        live.delete(id)
        continue
      }
      if (Date.now() - l.at > 30000 || Date.now() - l.start > 900000) {
        fail(r, '执行端失联或超时，请检查后重试')
        live.delete(id)
      }
    }
    for (const r of work.data.runs.filter(
      (r) => r.worker && r.status === 'queued' && Date.now() - Date.parse(r.created) > 120000,
    ))
      fail(r, '执行端未领取任务')
  }
  function handle(actor, p) {
    if (actor?.scope !== 'worker' || actor.role !== 'owner') throw Error('需要执行端令牌')
    const d = work.data,
      id = actor.key
    let w = d.workers.find((x) => x.id === id)
    if (p.op === 'poll') {
      const name = String(p.name || 'Daemon')
        .trim()
        .slice(0, 50)
      const engines = ['local', 'chat', 'codex'].filter((e) => p.engines?.includes(e))
      if (!w) {
        w = { id }
        d.workers.push(w)
      }
      const changed = !w.online || w.name !== name || String(w.engines) !== String(engines)
      Object.assign(w, { online: true, name, engines, seen: Date.now() })
      if (changed) work.persist()
      if ([...live.values()].some((x) => x.key === id)) return {}
      const r = d.runs.findLast((r) => r.worker === id && r.status === 'queued')
      if (!r) return {}
      const t = work.item(r.caseId)
      const notes = r.selected.map((k) =>
        d.notes.find((n) => n.id === k.id && n.state === 'active' && n.revision === k.revision),
      )
      const docs = r.docs.map((k) =>
        d.docs.find((n) => n.id === k.id && !n.deleted && n.revision === k.revision),
      )
      if (
        !engines.includes(r.engine) ||
        notes.some((n) => !n) ||
        docs.some((n) => !n) ||
        r.roster.some((a) =>
          a.derived.some(
            (k) =>
              !d.notes.some((n) => n.id === k.id && n.revision === k.revision && n.state === 'active'),
          ),
        )
      ) {
        fail(r, '执行器或所选资料已变化')
        return {}
      }
      const lease = randomUUID()
      live.set(r.id, { key: id, lease, at: Date.now(), start: Date.now() })
      r.related = r.selected
      r.started = new Date().toISOString()
      r.status = 'running'
      r.steps.push({ at: r.started, label: '执行端领取 · ' + name })
      work.persist()
      return {
        id: r.id,
        lease,
        job: {
          title: t.title,
          intent: t.intent,
          sources: t.sources.filter((x) => !x.superseded),
          template: r.template,
          mode: r.mode,
          engine: r.engine,
          instruction: r.instruction,
          members: r.members,
          pooling: r.pooling,
          limit: r.limit,
          agents: r.roster,
          knowledge: notes.map(({ id, revision, title, body }) => ({ id, revision, title, body })),
          docs: docs.map(({ id, revision, title, body }) => ({ id, revision, title, body })),
          file: t.file && { name: t.file.name, body: t.file.body },
          bundle: t.bundle?.files.map(({ path, body }) => ({ path, body })),
          decisions: t.decisions.map((x) => ({ title: x.title, answer: x.answer })),
          previous:
            t.room || t.step !== undefined
              ? t.cards
                  ?.map((x) => x.detail)
                  .join('\n')
                  .slice(0, 8000)
              : undefined,
        },
      }
    }
    const r = d.runs.find((r) => r.id === p.id),
      l = live.get(p.id)
    if (!w || !l || l.key !== id || l.lease !== p.lease || r?.status !== 'running')
      return { cancel: true }
    l.at = w.seen = Date.now()
    if (p.op === 'step') {
      r.steps.push({ at: new Date().toISOString(), label: String(p.label).slice(0, 160), phase: p.phase })
      work.persist()
    }
    if (p.op === 'fail' || p.op === 'finish') {
      try {
        const a = p.result
        const refs = work.item(r.caseId).sources
        if (p.op === 'fail') throw Error(String(p.error || '执行失败').slice(0, 160))
        if (
          !a?.ids?.length ||
          !a.ids.every((v) => r.roster.some((x) => x.id === v)) ||
          !a.cards?.length ||
          !Array.isArray(a.contributions) ||
          a.cards.some(
            (x) =>
              typeof x.title !== 'string' ||
              typeof x.detail !== 'string' ||
              !x.refs.every((y) => refs.some((z) => z.id === y)),
          )
        )
          throw Error('执行端返回的内容无效')
        if (a.fileBody != null && (typeof a.fileBody !== 'string' || a.fileBody.length > 24000))
          throw Error('文件过长')
        r.ids = a.ids
        work.finish(r, a)
      } catch (e) {
        fail(r, e.message)
      }
      live.delete(p.id)
    }
    return { ok: true }
  }
  return { handle, check }
}
