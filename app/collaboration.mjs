import { randomUUID } from 'node:crypto'
const assert = (v, m = '参数无效') => {
  if (!v) throw Error(m)
}
const text = (s, n, empty = false) => {
  s = typeof s === 'string' ? s.trim() : ''
  assert((empty || s) && s.length <= n, '请检查输入，最多 ' + n + ' 字')
  return s
}
const get = (a, id) => a?.find((x) => x.id === id)
const member = (d, id) =>
  id === 'me' || d.people.some((x) => x.id === id && x.account && ['member', 'admin'].includes(x.role))
const now = () => new Date().toISOString()
export const machine = (d, id) => get(d.agents, id) || get(d.squads, id)
export function available(d, a, user) {
  if (!a || a.archived) return false
  if (
    a.access &&
    a.access !== 'team' &&
    (a.owner || 'me') !== user &&
    !(a.access === 'selected' && a.allow?.includes(user))
  )
    return false
  return !a.mode || a.members.every((k) => available(d, get(d.agents, k), user))
}
export function checkUse(d, id, user) {
  const a = machine(d, id)
  assert(!a || available(d, a, user), '执行者已归档或当前账号没有运行权限')
}
export function visibleDoc(x, u) {
  return !x.personal || x.author === u.id
}
export const isBlocked = (d, t) => t.depends?.some((id) => get(d.cases, id)?.status !== 'done')
export const mutable = ['status', 'assignee', 'priority', 'project', 'label', 'due']
export function captureUndo(d, before, p, actor) {
  if (
    !['change', 'bulk'].includes(p.action) ||
    !p.fields ||
    !Object.keys(p.fields).length ||
    Object.keys(p.fields).some((k) => !mutable.includes(k))
  )
    return
  const records = []
  for (const id of p.action === 'bulk' ? p.ids : [p.id]) {
    const t = get(d.cases, id),
      was = get(before.cases, id)
    if (!t || !was || t.current !== was.current) return
    records.push({
      id,
      updated: t.updated,
      step: was.step,
      fields: Object.fromEntries(Object.keys(p.fields).map((k) => [k, was[k] || ''])),
    })
  }
  d.undos ??= {}
  d.undos[actor.id] = { id: randomUUID(), expires: Date.now() + 8000, records }
}
export function teamAction(d, p, api) {
  const { actor, item, editable, props, dispatch, audit, active, busy, notify, create } = api
  const admin = ['owner', 'admin'].includes(actor.role),
    uid = actor.id,
    name = actor.name || d.person,
    t = item(p.id)
  const log = (c, s) => audit(c, name + ' · ' + s)
  switch (p.action) {
    case 'undoChange': {
      const u = d.undos?.[uid]
      assert(u?.id === p.id && u.expires >= Date.now(), '已超过撤销时间')
      for (const k of u.records) {
        const x = item(k.id)
        editable(x)
        assert(x.updated === k.updated, '任务已被其他操作更新')
        props(x, k.fields)
        x.step = k.step
        log(x, '撤销上次修改')
      }
      delete d.undos[uid]
      return true
    }
    case 'shortcut': {
      const s = get(d.shortcuts, p.id)
      assert(!p.id || s)
      assert(!s || (s.team ? admin : s.uid === uid), '不能修改他人的快捷操作')
      if (p.remove) {
        assert(s)
        d.shortcuts.splice(d.shortcuts.indexOf(s), 1)
        return true
      }
      assert(!p.team || admin, '仅管理员可创建团队操作')
      if (p.target) {
        assert(machine(d, p.target))
        checkUse(d, p.target, uid)
      }
      const entry = {
        id: s?.id || randomUUID(),
        uid: s?.uid || uid,
        name: text(p.name, 38),
        body: text(p.body, 4000),
        target: p.target || '',
        team: !!p.team,
      }
      if (s) Object.assign(s, entry)
      else d.shortcuts.unshift(entry)
      return entry.id
    }
    case 'useShortcut': {
      const s = get(d.shortcuts, p.shortcut)
      assert(s && (s.team || s.uid === uid) && t && !t.room)
      api.reply({ action: 'reply', id: p.id, body: s.body, target: s.target, engine: 'local' }, actor)
      return t.id
    }
    case 'accessAgent': {
      const a = machine(d, p.id)
      assert(a, '执行者不存在')
      const owns = uid === (a.owner || 'me')
      if (p.op === 'archive' || p.op === 'restore') {
        assert(owns || admin, '没有管理权限')
        a.archived = p.op === 'archive'
        if (a.archived) {
          for (const r of d.runs.filter(
            (r) =>
              busy(r) && (r.target === a.id || r.squad === a.id || r.roster?.some((k) => k.id === a.id)),
          )) {
            r.status = 'cancelled'
            r.error = '执行者已归档'
            r.finished = now()
            const c = item(r.caseId)
            c.status = 'open'
            log(c, r.error)
          }
        }
      } else {
        assert(owns, '只有执行者所有人可以更改权限')
        assert(['private', 'team', 'selected'].includes(p.access))
        const allow = [...new Set(p.allow || [])]
        assert(allow.every((i) => member(d, i)))
        const owner = p.owner || uid
        assert(member(d, owner), '所有人必须是当前登录成员')
        Object.assign(a, { access: p.access, allow, owner })
      }
      return a.id
    }
    case 'duplicate': {
      editable(t)
      if (p.clear) {
        assert(t.duplicate)
        delete t.duplicate
        t.status = 'open'
        log(t, '取消重复标记')
        return t.id
      }
      const other = item(p.other)
      assert(
        !t.trashed &&
          other &&
          other.id !== t.id &&
          !other.room &&
          !t.room &&
          !other.archived &&
          !other.duplicate &&
          t.project === other.project,
        '请在同项目选择一项原任务',
      )
      assert(!d.cases.some((x) => x.duplicate === t.id), '此任务仍被引用为原任务')
      t.duplicate = other.id
      t.status = 'backlog'
      log(t, '重复于 ' + other.id)
      log(other, '关联重复任务 ' + t.id)
      return t.id
    }
    case 'discard': {
      editable(t)
      assert(admin || uid === (t.creator || 'me'), '仅创建人和管理员能移入回收站')
      if (p.restore) {
        assert(t.trashed)
        delete t.trashed
        t.archived = !!t.wasArchived
        delete t.wasArchived
        log(t, '从回收站恢复')
      } else {
        assert(
          !t.trashed &&
            !d.cases.some(
              (x) =>
                !x.trashed && (x.parent === t.id || x.duplicate === t.id || x.depends?.includes(t.id)),
            ),
          '先处理依赖此任务的关系或子任务',
        )
        t.wasArchived = !!t.archived
        t.archived = true
        t.trashed = now()
        for (const w of d.wakes) if (w.issue === t.id || w.target === t.id) w.enabled = false
        log(t, '移入回收站')
      }
      return t.id
    }
    case 'roomEdit': {
      editable(t)
      assert(t.room)
      if (p.title) t.title = text(p.title, 100)
      t.folder = text(p.folder, 40, true)
      if (p.defer) {
        assert(Date.parse(p.defer) > Date.now(), '请选择未来时间')
        t.reminder = new Date(p.defer).toISOString()
      } else delete t.reminder
      return t.id
    }
    case 'split': {
      editable(t)
      assert(!t.room)
      const ids = [...new Set(p.cards || [])]
      assert(ids.length && ids.length <= 24, '请选择 1 至 24 条结果')
      const cards = ids.map((id) => get(t.cards, id))
      assert(
        cards.every((k) => k && !k.child && k.type !== 'review'),
        '有结果已拆分或仍在评审',
      )
      let prior
      for (const k of cards) {
        const id = create({
          parent: t.id,
          project: t.project,
          title: k.title.slice(0, 100),
          intent: k.detail.slice(0, 16000),
          assignee: p.assignee || '',
          noAuto: true,
        })
        const c = item(id)
        c.basis = { id: t.id, refs: k.refs, run: t.current }
        if (p.chain && prior) c.depends = [prior]
        k.child = id
        prior = id
      }
      return prior
    }
    case 'retryRun': {
      editable(t)
      const r = get(d.runs, p.run)
      assert(
        r && r.caseId === t.id && ['failed', 'cancelled'].includes(r.status),
        '仅可重试已失败或已停止的执行',
      )
      assert(r.engine === 'local' && !r.worker, '模型或独立执行端需要从任务重新确认')
      assert(t.revision === r.revision, '材料已更新，请重新派工')
      const next = dispatch(t, {
        target: r.target || r.squad || r.members[0],
        engine: 'local',
        knowledge: r.selected,
      })
      next.retryOf = r.id
      return next.id
    }
    case 'docFolder': {
      const folder = text(p.folder, 48),
        next = text(p.next, 48, true)
      const docs = d.docs.filter((x) => x.folder === folder && !x.deleted && p.ids?.includes(x.id))
      assert(docs.length && docs.length === p.ids.length)
      for (const x of docs) {
        assert(x.revision === p.revisions[x.id], '版本已变化，请刷新')
        x.history.unshift({
          title: x.title,
          body: x.body,
          folder: x.folder,
          project: x.project,
          by: x.by,
          revision: x.revision,
          at: x.at,
        })
        x.folder = next
        x.revision++
        x.by = name
        x.at = now()
      }
      return true
    }
    default:
      return false
  }
}
