import { teamAction, checkUse } from './collaboration.mjs'
import { channelAction } from './channel.mjs'
import { knowledgeScope } from './access.mjs'
import { randomBytes, createHash } from 'node:crypto'
const uid = () => randomBytes(8).toString('hex')
const now = () => new Date().toISOString()
const test = (ok, message = '操作无效，请检查输入') => {
  if (!ok) throw Error(message)
}
const trim = (v, n = 200, allow = false) => {
  const s = typeof v === 'string' ? v.trim() : ''
  test((s || allow) && s.length <= n, '请检查必填项，最长 ' + n + ' 字')
  return s
}
const by = (a, id) => a.find((x) => x.id === id)
const status = ['open', 'working', 'review', 'blocked', 'done', 'backlog']
export const hashKey = (key) => createHash('sha256').update(key).digest('hex')
export function initOps(d) {
  d.channels ??= []
  d.docs ??= []
  d.wakes ??= []
  d.workflows ??= []
  d.shortcuts ??= []
  d.workers ??= []
  d.events ??= []
  d.hookLog ??= []
  for (const c of d.cases) {
    for (const m of c.comments || []) m.id ??= uid()
  }
}
export function dueAt(a, base = Date.now()) {
  if (a.schedule === 'hook') return null
  if (['daily', 'weekly'].includes(a.schedule)) {
    const [h, m] = a.clock.split(':').map(Number)
    const date = new Date(base)
    date.setHours(h, m, 0, 0)
    if (+date <= base) date.setDate(date.getDate() + 1)
    if (a.schedule === 'weekly') date.setDate(date.getDate() + ((a.day - date.getDay() + 7) % 7))
    return date.toISOString()
  }
  return new Date(base + a.minutes * 60000).toISOString()
}
export function conditions(d, w) {
  const c = by(d.cases, w.issue)
  if (!w.enabled || !c || c.archived) return false
  if (w.kind === 'at') return w.when <= now()
  if (w.kind === 'children') {
    const kids = d.cases.filter((a) => a.parent === c.id && !a.archived)
    return !!kids.length && kids.every((k) => k.status === 'done')
  }
  if (w.kind === 'reply') return c.comments.length > w.count
  if (w.kind === 'status') return by(d.cases, w.target)?.status === w.status
  return false
}
export function beforeDone(d, t) {
  test(!t.cards?.some((x) => x.type === 'review' && !x.resolution), '请先在任务中处理分歧')
  test(!t.depends?.some((id) => by(d.cases, id)?.status !== 'done'), '请先完成前置任务')
}
export const workflow = (d, t) =>
  by(d.workflows, d.projectInfo.find((x) => x.name === t.project)?.workflow)
export function initialized(d, t) {
  const first = workflow(d, t)?.steps[0]
  if (first) {
    t.step = 0
    if (!t.assignee) t.assignee = first.who
    if (t.status === 'open') t.status = first.status
  }
}
export function ops(d, p, api) {
  const { actor, c, editable, create, assignee, project, dispatch, audit, item, notify, busy, active } =
    api
  const name = actor.id === 'me' ? d.person : actor.name
  const log = (t, txt) => audit(t, name + ' · ' + txt)
  const alert = (text, t, recipient) => {
    notify(d, text, t.id, t.room ? 'chat' : 'issue')
    if (recipient) d.inbox[0].for = recipient
  }
  const owner = actor.role === 'owner'
  switch (p.action) {
    case 'channel':
    case 'channelReceive':
      return channelAction(d, p, api)
    case 'resources': {
      const a = by(d.projectInfo, p.id)
      test(a && owner)
      const docs = [...new Set(p.documents || [])]
      test(
        docs.length <= 3 &&
          docs.every((id) =>
            d.docs.some(
              (x) => x.id === id && !x.deleted && !x.personal && (!x.project || x.project === a.name),
            ),
          ),
        '请选至多三份有效文档',
      )
      const notes = [...new Set(p.library || [])]
      test(
        notes.length <= 3 &&
          notes.every((id) =>
            d.notes.some(
              (x) =>
                x.id === id &&
                x.kind !== 'quote' &&
                x.state === 'active' &&
                (!knowledgeScope(d, x) || knowledgeScope(d, x) === 'project:' + a.id),
            ),
          ),
        '请选至多三条可用知识',
      )
      const links = trim(p.links, 4000, true)
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
      test(
        links.length <= 12 &&
          links.every(
            (x) => /^https?:\/\/[^\s]+$/i.test(x) && !new URL(x).username && !new URL(x).password,
          ),
        '链接须以 https:// 或 http:// 开头，不得带凭据',
      )
      a.resources = { docs, notes, links }
      return a.id
    }
    case 'prices': {
      test(owner)
      const input = Number(p.input),
        output = Number(p.output)
      test([input, output].every((v) => Number.isFinite(v) && v >= 0 && v < 1000000))
      d.prices = { input, output, currency: p.currency === 'USD' ? 'USD' : 'CNY' }
      return
    }
    case 'workflow': {
      const old = by(d.workflows, p.id)
      test(!p.id || old)
      const name = trim(p.name, 40)
      test(p.steps.length >= 2 && p.steps.length <= 12, '请设置 2–12 个工作步骤')
      const steps = p.steps.map((s) => ({
        name: trim(s.name, 48),
        who: assignee(s.who),
        instruction: trim(s.instruction, 1200, true),
        status: status.includes(s.status) && s.status !== 'done' ? s.status : 'open',
      }))
      const obj = { id: old?.id || uid(), name, steps }
      if (p.detach) {
        test(old && owner, '仅所有者可以解除来源')
        obj.origin = null
      } else if (p.origin || old?.origin) {
        const n = by(d.notes, p.origin || old.origin.id)
        test(
          n?.state === 'active' &&
            n.kind !== 'quote' &&
            !knowledgeScope(d, n) &&
            n.revision === (p.revision || old?.origin?.revision),
          '来源知识已变化，请重新核对',
        )
        obj.origin = { id: n.id, revision: n.revision }
      }
      if (old) {
        test(
          !d.cases.some((t) => workflow(d, t)?.id === old.id && t.step >= steps.length),
          '现有任务仍在此步骤',
        )
        Object.assign(old, obj)
      } else d.workflows.push(obj)
      return obj.id
    }
    case 'projectOptions': {
      const a = by(d.projectInfo, p.id)
      test(a)
      test(owner, '由所有者管理项目访问范围')
      test(!p.workflow || by(d.workflows, p.workflow))
      if (p.private && !a.private) {
        const local = d.notes
          .filter((n) => (item(n.caseId)?.project || n.project) === a.name)
          .map((n) => n.id)
        test(
          !d.workflows.some((w) => local.includes(w.origin?.id)) &&
            !d.projectInfo.some((p) => p !== a && p.resources?.notes?.some((id) => local.includes(id))) &&
            !d.skills.some((s) => local.includes(s.origin?.id)) &&
            ![...d.agents, ...d.squads].some((v) => v.library?.some((id) => local.includes(id))) &&
            !d.cases.some((t) => t.project !== a.name && t.links?.some((id) => local.includes(id))),
          '请先解除外部任务、公共技能与成员的知识绑定',
        )
        test(!d.runs.some((r) => item(r.caseId)?.project === a.name && busy(r)), '请等待运行结束')
      }
      const members = (p.members || []).map(assignee)
      Object.assign(a, {
        owner: assignee(p.owner),
        private: !!p.private,
        members,
        workflow: p.workflow || '',
        folder: trim(p.folder, 40, true),
        archived: !!p.archived,
        pinned: !!p.pinned,
      })
      for (const t of d.cases.filter((t) => t.project === a.name))
        if (!workflow(d, t)?.steps[t.step]) t.step = 0
      d.projectInfo.sort((x, y) => Number(!!y.pinned) - Number(!!x.pinned))
      return a.id
    }
    case 'advance': {
      editable(c)
      const flow = workflow(d, c),
        step = flow?.steps[p.step]
      if (flow?.origin)
        test(
          d.notes.some(
            (n) => n.id === flow.origin.id && n.revision === flow.origin.revision && n.state === 'active',
          ),
          '来源已变化，请先复核工作流',
        )
      test(step && Number.isInteger(p.step), '请选择项目工作流中的步骤')
      if (p.step > (c.step || 0)) beforeDone(d, c)
      Object.assign(c, { step: p.step, status: step.status, assignee: step.who })
      log(c, '移交至 ' + step.name)
      alert('工作流移交 · ' + c.title, c)
      if (p.start && [...d.squads, ...d.agents].some((a) => a.id === c.assignee))
        dispatch(c, { engine: 'local' })
      return c.id
    }
    case 'relation': {
      editable(c)
      const b = item(p.other)
      test(b && b !== c && !b.room && !b.archived)
      test(b.project === c.project, '请选择同一项目中的任务')
      const key = p.kind === 'depends' ? 'depends' : 'related'
      const contains = (x, v, seen = new Set()) => {
        if (x.id === v) return true
        if (seen.has(x.id)) return false
        seen.add(x.id)
        return (x.depends || []).some((k) => contains(item(k), v, seen))
      }
      if (!p.remove && key === 'depends') {
        test(!contains(b, c.id), '不能形成循环依赖')
        test(c.status !== 'done' || b.status === 'done', '请先重新打开任务')
      }
      const set = (x, y) =>
        (x[key] = p.remove
          ? (x[key] || []).filter((id) => id !== y.id)
          : [...new Set([...(x[key] || []), y.id])])
      set(c, b)
      if (key === 'related') set(b, c)
      log(c, (p.remove ? '解除关联 ' : '关联 ') + b.id)
      return
    }
    case 'custom': {
      editable(c)
      const key = trim(p.key, 28)
      c.attributes = (c.attributes || []).filter((x) => x.key !== key)
      if (!p.remove) c.attributes.push({ key, value: trim(p.value, 300) })
      log(c, '修改属性 ' + key)
      return
    }
    case 'subscribe': {
      test(c)
      const list = new Set(c.watchers || [])
      if (list.has(actor.id)) list.delete(actor.id)
      else list.add(actor.id)
      c.watchers = [...list]
      return
    }
    case 'inbox':
    case 'read': {
      for (const x of d.inbox.filter((e) => !p.id || e.id === p.id)) {
        const personal = ((x.personal ??= {})[actor.id] ??= {})
        if (p.op === 'snooze') {
          const date = new Date(p.until)
          test(+date > Date.now(), '请选择未来的时间')
          personal.until = date.toISOString()
          personal.read = false
        } else if (p.op === 'restore') {
          personal.archive = false
          personal.until = null
        } else if (p.op === 'archive') personal.archive = true
        else personal.read = p.op !== 'unread'
      }
      return
    }
    case 'commentEdit':
    case 'reaction': {
      test(c)
      const m = by(c.comments, p.comment)
      test(m && !m.deleted)
      if (p.action === 'reaction') {
        const thumbs = new Set(m.thumbs || [])
        if (thumbs.has(actor.id)) thumbs.delete(actor.id)
        else thumbs.add(actor.id)
        m.thumbs = [...thumbs]
        return
      }
      if (p.op === 'pin') m.pinned = !m.pinned
      else if (p.op === 'resolve') m.resolved = !m.resolved
      else {
        editable(c)
        test(owner || actor.id === (m.uid || 'me'), '只能编辑自己的评论')
        m.history ??= []
        m.history.unshift({ body: m.body, at: now() })
        if (p.op === 'delete') {
          m.deleted = true
          m.body = ''
        } else m.body = trim(p.body, 12000)
        const obsolete = c.sources.filter((x) => m.refs.includes(x.id))
        for (const x of obsolete) x.superseded = true
        if (!m.deleted) {
          const next = api.messages(m.body, c.sources.length)
          test(next.length + c.sources.length <= 200, '材料超过 200 行')
          c.sources.push(...next)
          m.refs = next.map((x) => x.id)
        }
        c.revision++
      }
      log(c, '更新讨论')
      return
    }
    case 'wake': {
      test(c && !c.room)
      test(['at', 'children', 'reply', 'status'].includes(p.kind))
      if (p.kind === 'at') test(Date.parse(p.when) > Date.now(), '请选择未来的时间')
      if (p.kind === 'status')
        test(
          item(p.waitFor) && item(p.waitFor).project === c.project && status.includes(p.status),
          '请指定同项目任务与状态',
        )
      const w = {
        id: uid(),
        issue: c.id,
        creator: actor.id,
        kind: p.kind,
        when: p.kind === 'at' ? new Date(p.when).toISOString() : undefined,
        status: p.status,
        target: p.waitFor,
        agent: assignee(p.agent),
        count: c.comments.length,
        enabled: true,
        text: trim(p.text, 240, true),
      }
      test(!w.agent || [...d.agents, ...d.squads].some((a) => a.id === w.agent))
      if (w.agent) checkUse(d, w.agent, actor.id)
      d.wakes.unshift(w)
      log(c, '添加唤醒条件')
      return w.id
    }
    case 'wakeToggle':
    case 'cancelWake':
    case 'wakeNow': {
      const w = by(d.wakes, p.id)
      test(w && !w.fired)
      if (p.action === 'cancelWake') {
        d.wakes.splice(d.wakes.indexOf(w), 1)
        return
      }
      if (p.action === 'wakeToggle') {
        w.enabled = !w.enabled
        return
      }
      const t = item(w.issue)
      if (busy(active(t)) || !conditions(d, w)) return
      w.enabled = false
      w.fired = now()
      if (w.text) {
        const lines = api.messages(w.text, t.sources.length)
        test(lines.length + t.sources.length <= 200)
        t.sources.push(...lines)
        t.revision++
      }
      if (w.agent) {
        checkUse(d, w.agent, w.creator || 'me')
        dispatch(t, { target: w.agent })
      }
      log(t, '任务唤醒 · ' + (w.text || '条件已满足'))
      alert('任务已唤醒 · ' + t.title, t)
      return t.id
    }
    case 'doc': {
      const old = by(d.docs, p.id)
      test(!p.id || old)
      if (old) test(p.revision === old.revision, '文档版本已更新，请重新打开核对后保存')
      const doc = old || {
        id: uid(),
        history: [],
        replies: [],
        revision: 0,
        personal: !!p.personal,
        author: actor.id,
      }
      const snapshot = ({ title, body, folder, project, by, at, revision, deleted }) => ({
        title,
        body,
        folder,
        project,
        by,
        at,
        revision,
        deleted,
      })
      const was = old && snapshot(doc)
      if (p.op === 'recover') {
        const r = doc.history.find((x) => x.revision === p.version)
        test(r)
        Object.assign(doc, { title: r.title, body: r.body, folder: r.folder, deleted: false })
      } else if (p.op === 'trash' || p.op === 'restore') doc.deleted = p.op === 'trash'
      else {
        const target = project(p.project)
        test(!doc.personal || !target, '个人文档不能直接绑定项目')
        test(!old || doc.project === target, '已有文档不能跨项目移动')
        Object.assign(doc, {
          title: trim(p.title, 100),
          body: typeof p.body === 'string' && p.body.length <= 50000 ? p.body : trim(p.body, 50000, true),
          folder: trim(p.folder, 48, true),
          project: target,
        })
      }
      if (old) doc.history.unshift(was)
      else d.docs.unshift(doc)
      doc.revision++
      doc.by = name
      doc.at = now()
      return doc.id
    }
    case 'docReply': {
      const doc = by(d.docs, p.id)
      test(doc && !doc.deleted)
      if (p.reply) {
        const m = by(doc.replies, p.reply)
        test(m)
        m.resolved = !m.resolved
      } else doc.replies.push({ id: uid(), at: now(), body: trim(p.body, 4000), by: name })
      return doc.id
    }
    case 'timer': {
      const old = by(d.timers, p.id)
      test(!p.id || old)
      const schedule = ['daily', 'weekly', 'hook'].includes(p.schedule) ? p.schedule : 'interval'
      const minutes = Number(p.minutes || 1440),
        day = Number(p.day || 0)
      test(Number.isInteger(minutes) && minutes >= 1 && minutes <= 525600)
      const clock = p.clock || '09:00'
      test(/^([01]\d|2[0-3]):[0-5]\d$/.test(clock) && Number.isInteger(day) && day >= 0 && day <= 6)
      const a = old || { id: uid(), enabled: true, history: [] }
      const who = assignee(p.assignee)
      test(!who || [...d.agents, ...d.squads].some((x) => x.id === who), '请选择 Agent 或小队')
      test(!p.runOnly || who, '仅运行需要指定执行者')
      const engine = p.engine || 'local'
      test(engine === 'local' || (owner && p.approve === true), '需同意周期模型调用')
      Object.assign(a, {
        title: trim(p.title, 100),
        intent: trim(p.intent, 16000),
        project: project(p.project),
        assignee: who,
        minutes,
        clock,
        day,
        schedule,
        runOnly: !!p.runOnly,
        engine,
      })
      a.next = dueAt(a)
      if (!old) d.timers.unshift(a)
      return a.id
    }
    case 'hook': {
      const a = by(d.timers, p.id)
      test(owner && a)
      const token = randomBytes(30).toString('base64url')
      a.hookHash = p.disable ? '' : hashKey(token)
      return p.disable ? '' : token
    }
    case 'toggle':
    case 'tick': {
      const a = by(d.timers, p.id)
      test(a, '自动化不存在')
      if (p.action === 'toggle') a.enabled = !a.enabled
      else {
        if (p.scheduled && (!a.enabled || !a.next || a.next > now())) return
        if (p.hookId) {
          test(a.enabled && a.hookHash, '自动化已停用')
          const prior = a.history?.find((e) => e.hookId === p.hookId)
          if (prior) return prior.issue
        }
        a.last = now()
        const reason = p.hookId ? 'Webhook' : p.scheduled ? '计划' : '手动'
        const tid = create({
          title: a.title,
          intent: a.intent + (p.extra ? '\n外部事件 · ' + trim(p.extra, 4000) : ''),
          timer: a.id,
          project: a.project,
          assignee: a.assignee,
          dispatch: !!a.assignee,
          engine: a.engine,
          approve: true,
        })
        const next = item(tid)
        next.runOnly = !!a.runOnly
        a.task = tid
        ;(a.history ??= []).unshift({
          at: a.last,
          issue: tid,
          run: next.current,
          reason,
          hookId: p.hookId,
        })
        if (!a.runOnly) alert('自动化创建任务 · ' + a.title, next)
      }
      if (!p.hookId) a.next = dueAt(a)
      return a.task
    }
    case 'roomQueue': {
      test(c?.room && busy(active(c)))
      ;(c.queue ??= []).push({ body: trim(p.body, 12000), name, actor: actor.id })
      return
    }
    case 'roomNext': {
      if (!c?.queue?.length || busy(active(c))) return
      const next = c.queue.shift()
      api.reply(
        { action: 'reply', id: c.id, body: next.body },
        { id: next.actor, name: next.name, role: 'member' },
      )
      return
    }
    default:
      return teamAction(d, p, api)
  }
}
