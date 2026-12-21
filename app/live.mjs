import { canSee } from './access.mjs'
import { visibleDoc } from './collaboration.mjs'

// Compute one contiguous edit per draft. If several edits overlap, ask the authors.
function span(base, text) {
  let start = 0,
    end = base.length,
    tail = text.length
  while (start < end && start < tail && base[start] === text[start]) start++
  while (end > start && tail > start && base[end - 1] === text[tail - 1]) {
    end--
    tail--
  }
  return { start, end, value: text.slice(start, tail) }
}
export function mergeBody(base, local, remote) {
  if (base === remote || local === remote) return local
  if (base === local) return remote
  const [a, b] = [span(base, local), span(base, remote)].sort((x, y) => x.start - y.start)
  if (a.start === b.start || a.end > b.start) return null
  return base.slice(0, a.start) + a.value + base.slice(a.end, b.start) + b.value + base.slice(b.end)
}
export function liveRoom(work) {
  const online = new Map()
  return (p, u) => {
    const d = work.data
    const doc = d.docs.find((x) => x.id === p.id && !x.deleted)
    if (
      u.api ||
      (p.authorId !== undefined && p.authorId !== u.id) ||
      !doc ||
      !visibleDoc(doc, u) ||
      !canSee(
        d.projectInfo.find((x) => x.name === doc.project),
        u,
      )
    )
      throw Error('无法访问文档')
    if (typeof p.client !== 'string' || !/^[a-z0-9-]{1,48}$/i.test(p.client)) throw Error('无效会话')
    const key = u.id + '/' + p.client
    for (const [k, x] of online) if (Date.now() - x.at > 8500) online.delete(k)
    if (p.leave) {
      online.delete(key)
      return { ok: true }
    }
    online.set(key, {
      doc: doc.id,
      name: u.id === 'me' ? d.person : u.name,
      at: Date.now(),
      cursor: Math.max(0, Math.min(doc.body.length, Number(p.cursor) || 0)),
    })
    const peers = [...online]
      .filter(([k, x]) => k !== key && x.doc === doc.id)
      .map(([, x]) => ({ name: x.name, cursor: x.cursor }))
    const same = p.revision === doc.revision
    let conflict = false
    if (p.body !== undefined) {
      if (u.role === 'guest' || typeof p.body !== 'string' || p.body.length > 50000)
        throw Error('没有编辑权限或正文过长')
      const base = same ? doc : doc.history.find((x) => x.revision === p.revision)
      const merged = base ? mergeBody(base.body, p.body, doc.body) : null
      if (merged === null) conflict = true
      else if (merged !== doc.body) {
        if (merged.length > 50000) throw Error('合并结果超过 50000 字')
        work.update(
          {
            action: 'doc',
            id: doc.id,
            revision: doc.revision,
            title: doc.title,
            folder: doc.folder,
            project: doc.project,
            body: merged,
          },
          u,
        )
      }
    }
    return {
      peers,
      conflict,
      revision: doc.revision,
      by: doc.by,
      title: doc.title,
      body: !same || p.body !== undefined ? doc.body : undefined,
    }
  }
}
