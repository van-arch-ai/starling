import { crosscheck } from './evidence.mjs'
import { captureUndo, isBlocked, checkUse, available } from './collaboration.mjs'
import { knowledgeScope, mayUse, canReadCase } from './access.mjs'
import { initOps, beforeDone } from './ops.mjs'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { agents, sample, seedNotes } from './seed.mjs'
import { messages } from './rules.mjs'
import { studio, upgrade, notify } from './studio.mjs'
export const now = () => new Date().toISOString()
export const uid = () => randomUUID().slice(0, 12)
export const busy = (r) => r && ['queued', 'running'].includes(r.status)
const required = (ok, msg) => {
  if (!ok) throw new Error(msg)
}
function clean(value, max = 180, optional = false) {
  const text = typeof value === 'string' ? value.trim() : ''
  required((optional || text) && text.length <= max, '内容不能为空或超过 ' + max + ' 字')
  return text
}
export const audit = (c, text) => {
  // A timestamp doubles as an optimistic edit token, even for changes in the same millisecond.
  const time = new Date(Math.max(Date.now(), (Date.parse(c.updated) || 0) + 1)).toISOString()
  c.updated = time
  c.history.unshift({ time, text })
}
export function openWorkspace(dir, engines, options = {}) {
  const db = new DatabaseSync(join(dir, 'starling.sqlite'))
  db.exec(
    'PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2500; CREATE TABLE IF NOT EXISTS app(id INTEGER PRIMARY KEY, body TEXT NOT NULL)',
  )
  const get = db.prepare('SELECT body FROM app WHERE id=1')
  const save = db.prepare('INSERT OR REPLACE INTO app(id,body) VALUES(1,?)')
  const raw = get.get()
  let data = raw
    ? JSON.parse(raw.body)
    : {
        cases: [],
        agents: structuredClone(agents),
        projects: options.empty ? [] : ['客户迁移', '日常协作'],
        notes: [],
        runs: [],
        version: 0,
        person: '我',
      }
  function persist() {
    data.version++
    save.run(JSON.stringify(data))
  }
  const item = (id) => data.cases.find((c) => c.id === id)
  const active = (c) => data.runs.find((r) => r.id === c.current)
  function note({
    title,
    body,
    kind,
    caseId,
    project = '',
    collection = '',
    refs = [],
    state = 'active',
    sample = false,
  }) {
    const n = {
      id: uid(),
      revision: 1,
      title,
      body,
      kind,
      caseId,
      project,
      collection,
      refs,
      state,
      sample,
      created: now(),
      log: [],
      feedback: [],
    }
    if (
      kind !== 'quote' &&
      data.notes.some(
        (x) =>
          x.state === 'active' &&
          x.kind !== 'quote' &&
          knowledgeScope(data, x) === knowledgeScope(data, n) &&
          x.title.trim().toLowerCase() === title.trim().toLowerCase() &&
          x.body !== body,
      )
    )
      n.state = 'pending'
    data.notes.unshift(n)
    return n
  }
  function run(c, p, actor) {
    required(!busy(active(c)) && !c.archived, '请等待当前运行结束')
    const engine = p.engine || 'local'
    required(
      p.worker
        ? data.workers.some((x) => x.id === p.worker && x.engines.includes(engine))
        : engines.includes(engine),
      '执行器不可用',
    )
    required(engine === 'local' || p.approve === true, '使用模型前请确认材料范围')
    const mode = ['single', 'leader'].includes(p.mode) ? p.mode : 'squad'
    const members = Array.isArray(p.members) ? [...new Set(p.members)] : []
    required(
      !members.length ||
        (members.length <= (mode === 'single' ? 1 : 6) &&
          members.every((id) => data.agents.some((a) => a.id === id))),
      '成员配置无效',
    )
    const selected = Array.isArray(p.knowledge) ? p.knowledge : []
    required(
      selected.length <= 3 &&
        selected.every((k) =>
          data.notes.some(
            (n) =>
              mayUse(data, n, c) &&
              n.id === k.id &&
              n.revision === k.revision &&
              n.kind !== 'quote' &&
              n.state === 'active',
          ),
        ),
      '所选知识已变化或超过 3 条，请重新选择',
    )
    const r = {
      id: uid(),
      caseId: c.id,
      revision: c.revision,
      status: 'queued',
      created: now(),
      mode,
      engine,
      members,
      squad: p.squad,
      target: p.target,
      worker: p.worker,
      instruction: p.instruction,
      template: c.template,
      limit: p.limit,
      fileVersion: c.file?.version,
      bundleRevision: c.bundle?.version,
      bundleBase: c.bundle?.base,
      docs: (c.documents || [])
        .map((id) => data.docs.find((x) => x.id === id && !x.deleted))
        .filter(Boolean)
        .map((x) => ({ id: x.id, revision: x.revision })),
      roster: data.agents
        .filter((a) => options.seeding || available(data, a, actor.id))
        .filter((a) => !members.length || members.includes(a.id))
        .map((a) => {
          const skills = (a.tools || [])
            .map((id) => data.skills?.find((s) => s.id === id))
            .filter(
              (s) =>
                s &&
                (!s.origin ||
                  data.notes.some(
                    (n) =>
                      n.id === s.origin.id && n.revision === s.origin.revision && n.state === 'active',
                  )),
            )
          return {
            ...a,
            derived: skills.map((s) => s.origin).filter(Boolean),
            desc: [a.desc, ...skills.map((s) => s.body)].join('\n'),
          }
        }),
      selected,
      pooling: p.pooling === 'max' ? 'max' : 'mean',
      steps: [],
      related: [],
      inputSize: c.sources.length,
    }
    required(
      r.roster.length >= (mode === 'single' ? 1 : mode === 'leader' ? 2 : 3),
      '可用的 Agent 不足，请调整小队或使用单人模式',
    )
    if (p.worker)
      required(
        data.workers.some((x) => x.id === p.worker && x.online && x.engines.includes(engine)) &&
          p.approve === true,
        '该执行端不可用或尚未授权',
      )
    data.runs.unshift(r)
    c.current = r.id
    c.mode = mode
    c.status = 'working'
    audit(c, mode === 'single' ? '已安排单人分析' : '已安排小队协作')
    return r
  }
  function act(p, actor) {
    const c = item(p.id)
    const actingAs = (id, t) => {
      const user = id === 'me' ? { id, role: 'owner' } : data.people.find((a) => a.id === id && a.account)
      required(
        user && ['owner', 'admin', 'member'].includes(user.role) && canReadCase(data, t, user),
        '派工账号已失去项目权限',
      )
      return user
    }
    if (p.action === 'wakeNow') {
      const wake = data.wakes.find((w) => w.id === p.id)
      if (wake) actor = actingAs(wake.creator || 'me', item(wake.issue))
    } else if (p.action === 'resumeDependency' && c)
      actor = actingAs(c.assignedBy || c.creator || 'me', c)
    else if (p.action === 'roomNext' && c?.queue?.length) actor = actingAs(c.queue[0].actor || 'me', c)
    const permittedRun = (t, params) => {
      if (!options.seeding) {
        for (const id of params.members || []) checkUse(data, id, actor.id)
        if (params.squad) checkUse(data, params.squad, actor.id)
      }
      const r = run(t, params, actor)
      r.requestedBy = actor.id
      return r
    }
    if (p.action === 'retryRun' && c) {
      const old = data.runs.find((x) => x.id === p.run && x.id === c.current && x.caseId === c.id)
      required(
        old && ['failed', 'cancelled'].includes(old.status) && old.engine === 'local' && !old.worker,
        '请从任务重新确认派工',
      )
      required(
        c.revision === old.revision &&
          old.docs?.every((k) =>
            data.docs.some((x) => x.id === k.id && !x.deleted && x.revision === k.revision),
          ),
        '材料已变化，请重新派工',
      )
      if (!old.target) {
        const next = permittedRun(c, {
          engine: 'local',
          mode: old.mode,
          members: old.members,
          pooling: old.pooling,
          knowledge: old.selected,
        })
        next.retryOf = old.id
        return next.id
      }
    }
    const result = studio(data, p, { audit, run: permittedRun, busy, active, item, actor })
    if (result !== false) return result
    if (p.action === 'create') {
      const text = clean(p.text || p.intent, 40000),
        title = clean(p.title || p.intent?.slice(0, 45) || text.slice(0, 38), 100)
      const project = clean(p.project || '日常协作', 32)
      const sources = messages(text)
      required(sources.length <= 150, '每个事项最多 150 条材料')
      const next = {
        id: 'ST-' + (data.cases.length + 1),
        title,
        project,
        intent: clean(p.intent || '梳理材料，列出事实、承诺和待核实的问题。', 800),
        owner: clean(p.owner || data.person, 32),
        created: now(),
        priority: p.priority === '高' ? '高' : '普通',
        revision: 1,
        sources,
        history: [],
        decisions: [],
        pinned: false,
        archived: false,
        sample: !!options.seeding,
      }
      audit(next, '创建事项，添加 ' + sources.length + ' 条材料')
      permittedRun(next, p)
      data.cases.unshift(next)
      if (!data.projects.includes(project)) {
        data.projects.push(project)
        data.projectInfo?.push({ id: uid(), name: project, desc: '' })
      }
      return next.id
    }
    if (p.action === 'agent') {
      const a = data.agents.find((a) => a.id === p.agent)
      const fields = {
        name: clean(p.name, 20),
        role: clean(p.role, 24),
        desc: clean(p.desc, 500),
        skills: clean(p.skills, 200),
      }
      if (a) Object.assign(a, fields)
      else {
        required(data.agents.length < 30, '成员数量已达上限')
        data.agents.push({ ...fields, id: 'agent' + uid(), color: 'violet' })
      }
      return
    }
    if (p.action === 'project') {
      const title = clean(p.title, 32)
      if (!data.projects.includes(title)) {
        data.projects.push(title)
        data.projectInfo.push({ id: uid(), name: title, desc: '' })
      }
      return
    }
    if (p.action === 'profile') {
      data.person = clean(p.name, 20)
      return
    }
    if (p.action === 'note' || p.action === 'kbImport') {
      const refs = p.refs || []
      const project = c ? '' : clean(p.project, 32, true)
      required(!project || data.projects.includes(project), '项目不存在')
      if (p.sourceDoc) {
        const src = data.docs.find((x) => x.id === p.sourceDoc && !x.deleted)
        required(
          src && src.project === project && src.revision === Number(p.docRevision),
          '来源文档已更新或项目不匹配',
        )
      }
      const collection = clean(p.collection, 40, true)
      const scope = knowledgeScope(data, { caseId: c?.id, project })
      required(
        Array.isArray(refs) && refs.every((ref) => c?.sources.some((s) => s.id === ref)),
        '无效引用',
      )
      const title = clean(p.title, 100),
        body = clean(p.body, 16000)
      required(
        !data.notes.some(
          (n) =>
            knowledgeScope(data, n) === scope &&
            n.title === title &&
            n.body === body &&
            n.state !== 'revoked',
        ),
        '相同知识已存在，可直接复用',
      )
      const n = note({
        title,
        body,
        kind: p.kind === 'method' ? 'method' : 'decision',
        caseId: c?.id,
        project,
        collection,
        refs,
        state: p.draft ? 'pending' : 'active',
      })
      if (c) audit(c, (n.state === 'pending' ? '提出候选 · ' : '人工确认知识 · ') + n.title)
      n.origin = clean(p.origin, 300, true)
      if (p.action === 'kbImport') n.remote = p.remote
      if (p.sourceDoc) n.document = { id: p.sourceDoc, revision: Number(p.docRevision) }
      if (n.state === 'pending') notify(data, '待审核知识 · ' + title, n.id, 'note')
      return n.id
    }
    if (p.action === 'knowledge') {
      const n = data.notes.find((x) => x.id === p.note)
      required(n && n.revision === p.revision, '知识已更新，请刷新后再操作')
      const before = {
        title: n.title,
        collection: n.collection,
        body: n.body,
        state: n.state,
        at: now(),
        person: actor.name || data.person,
        op: p.op,
        feedback: n.feedback.slice(),
      }
      if (p.op === 'feedback') {
        required(
          c && mayUse(data, n, c) && n.state === 'active' && ['适用', '例外', '过期'].includes(p.value),
          '反馈不适用',
        )
        n.feedback.unshift({ caseId: c.id, value: p.value, time: now(), revision: n.revision })
        audit(c, `知识反馈 · ${n.title} · ${p.value}`)
        if (p.value === '过期') n.state = 'pending'
      } else if (p.op === 'publish') {
        const duplicates = data.notes.filter(
          (k) =>
            n.kind !== 'quote' &&
            k.id !== n.id &&
            knowledgeScope(data, k) === knowledgeScope(data, n) &&
            k.kind !== 'quote' &&
            k.title.toLowerCase() === n.title.toLowerCase() &&
            k.state === 'active',
        )
        if (duplicates.length) {
          required(
            p.replace === true && duplicates.every((k) => p.ids?.includes(k.id + '@' + k.revision)),
            '同名知识存在冲突，请核对后决定是否替换',
          )
          for (const prev of duplicates) {
            prev.log.unshift({
              title: prev.title,
              collection: prev.collection,
              body: prev.body,
              state: prev.state,
              at: now(),
              op: 'replace',
              person: actor.name || data.person,
              feedback: prev.feedback.slice(),
            })
            prev.revision++
            prev.state = 'revoked'
          }
        }
        n.state = 'active'
      } else if (p.op === 'revoke') n.state = 'revoked'
      else if (p.op === 'edit') {
        required(n.kind !== 'quote', '原话不能改写')
        n.title = clean(p.title, 100)
        if (p.collection !== undefined) n.collection = clean(p.collection, 40, true)
        n.body = clean(p.body, 16000)
      } else if (p.op === 'undo') {
        required(n.log.length, '没有可还原的操作')
        const prior = n.log[0]
        Object.assign(n, {
          title: prior.title,
          collection: prior.collection || '',
          body: prior.body,
          state: prior.state,
          feedback: prior.feedback || [],
        })
      } else throw Error('未知知识动作')
      if (
        n.kind !== 'quote' &&
        n.state === 'active' &&
        data.notes.some(
          (k) =>
            k.id !== n.id &&
            knowledgeScope(data, k) === knowledgeScope(data, n) &&
            k.kind !== 'quote' &&
            k.state === 'active' &&
            k.title.toLowerCase() === n.title.toLowerCase(),
        )
      )
        n.state = 'pending'
      n.log.unshift(before)
      n.revision++
      return n.id
    }
    required(c, '找不到事项')
    const r = active(c)
    if (p.action === 'pin') {
      c.pinned = !c.pinned
      return
    }
    if (p.action === 'comment') {
      audit(c, data.person + ' · ' + clean(p.text, 2000))
      return
    }
    if (p.action === 'stop') {
      required(busy(r), '运行已结束')
      r.status = 'cancelled'
      r.finished = now()
      c.status = 'open'
      audit(c, '已停止执行')
      return
    }
    required(!busy(r), '当前运行尚未结束')
    if (p.action === 'archive') {
      c.archived = !c.archived
      audit(c, c.archived ? '已归档' : '已恢复')
      return
    }
    if (p.action === 'edit') {
      c.title = clean(p.title, 100)
      c.owner = clean(p.owner, 32)
      c.project = clean(p.project, 32)
      c.priority = p.priority === '高' ? '高' : '普通'
      if (!data.projects.includes(c.project)) {
        data.projects.push(c.project)
        data.projectInfo.push({ id: uid(), name: c.project, desc: '' })
      }
      audit(c, '更新事项信息')
      return
    }
    if (p.action === 'status') {
      required(['open', 'done'].includes(p.status), '状态无效')
      required(
        p.status !== 'done' || !c.cards?.some((k) => k.type === 'review' && !k.resolution),
        '请先处理分歧',
      )
      if (p.status === 'done') beforeDone(data, c)
      c.status = p.status
      audit(c, p.status === 'done' ? '人工标为已完成' : '重新打开事项')
      return
    }
    if (p.action === 'append') {
      const add = messages(clean(p.text, 30000), c.sources.length)
      required(
        c.sources.length + add.length <= 150 &&
          [...c.sources, ...add].reduce((sum, m) => sum + m.line.length, 0) <= 40000,
        '材料超限，最多 150 条、40000 字',
      )
      c.sources.push(...add)
      c.revision++
      audit(c, '补充 ' + add.length + ' 条材料，重新核对')
      p.mode = p.mode || c.mode
      permittedRun(c, p)
      return
    }
    if (p.action === 'run') {
      permittedRun(c, p)
      return
    }
    if (p.action === 'decide') {
      const card = c.cards?.find((x) => x.id === p.card)
      required(card && !card.resolution, '判断已变化，请查看最新结果')
      const answer = clean(p.answer, 2000)
      const decision = {
        card: card.id,
        title: card.title,
        answer,
        refs: card.refs,
        at: now(),
        person: actor.name || data.person,
        revision: c.revision,
      }
      card.resolution = decision
      c.decisions.unshift(decision)
      if (p.publish)
        note({ title: card.title, body: answer, caseId: c.id, refs: card.refs, kind: 'decision' })
      c.status = c.cards.some((x) => x.type === 'review' && !x.resolution) ? 'review' : 'open'
      audit(c, '人工核实 · ' + card.title + ' · ' + answer)
      return
    }
    throw Error('未知操作')
  }
  function checkActive() {
    for (const r of data.runs.filter(busy)) {
      const user = r.requestedBy || 'me'
      const who =
        user === 'me' ? { id: user, role: 'owner' } : data.people.find((x) => x.account && x.id === user)
      const c = item(r.caseId)
      const ok =
        who &&
        ['member', 'admin', 'owner'].includes(who.role) &&
        canReadCase(data, c, who) &&
        (!r.squad ||
          available(
            data,
            data.squads.find((s) => s.id === r.squad),
            user,
          )) &&
        (r.roster || []).every((a) =>
          available(
            data,
            data.agents.find((x) => x.id === a.id),
            user,
          ),
        )
      if (ok) continue
      r.status = 'cancelled'
      r.finished = now()
      r.error = '账号、项目或执行者权限已变更'
      if (c && r.id === c.current) {
        c.status = 'open'
        audit(c, r.error)
      }
    }
  }
  function update(p, actor = { id: 'me', role: 'owner' }) {
    const old = structuredClone(data)
    try {
      const result = act(p, actor)
      if (data.events) {
        if (['accessAgent', 'projectOptions', 'squad', 'remove'].includes(p.action)) checkActive()
        captureUndo(data, old, p, actor)
        if (['bulk', 'change', 'relation', 'status'].includes(p.action)) {
          const prev = new Map(old.cases.map((t) => [t.id, t]))
          for (const t of data.cases)
            if (
              prev.get(t.id)?.depends?.length &&
              isBlocked(old, prev.get(t.id)) &&
              !isBlocked(data, t) &&
              !busy(active(t))
            ) {
              try {
                act({ action: 'resumeDependency', id: t.id }, { id: 'me', role: 'owner' })
              } catch (e) {
                notify(data, '等待重新派工 · ' + e.message, t.id)
              }
            }
        }
      }
      if (data.events) {
        data.events.unshift({
          at: now(),
          by: actor.id,
          action: p.action,
          ref: p.action === 'hook' ? '' : p.id || '',
        })
        data.events = data.events.slice(0, 500)
      }
      persist()
      return result
    } catch (e) {
      data = old
      throw e
    }
  }
  function finish(r, result) {
    const c = item(r.caseId)
    if (r.id !== c.current || r.revision !== c.revision || !busy(r)) return
    const documents = (r.docs || []).map((k) =>
      data.docs.find((x) => x.id === k.id && !x.deleted && !x.personal && x.revision === k.revision),
    )
    const lookup = (k) =>
      data.notes.find(
        (n) => n.id === k.id && n.state === 'active' && n.revision === k.revision && mayUse(data, n, c),
      )
    const notes = (r.related || []).map(lookup)
    if (
      documents.includes(undefined) ||
      notes.includes(undefined) ||
      r.roster?.some((a) => a.derived?.some((k) => !lookup(k)))
    ) {
      r.status = 'failed'
      r.finished = now()
      r.error = '执行期间参考资料已变更，请核对后重新派工'
      c.status = 'open'
      audit(c, r.error)
      notify(data, '资料已更新 · ' + c.title, c.id, c.room ? 'chat' : 'issue')
      persist()
      return
    }
    const { evidence, reviews } = crosscheck(c, documents, notes)
    result.evidence = evidence
    for (const review of reviews)
      if (
        !result.cards.some(
          (x) =>
            x.type === 'review' && x.detail === review.detail && x.refs.join() === review.refs.join(),
        )
      )
        result.cards.push(review)
    const cards = result.cards.map((x) => {
      const previous = c.cards?.find(
        (o) =>
          o.evidence?.revision === x.evidence?.revision &&
          o.evidence?.id === x.evidence?.id &&
          o.type === x.type &&
          o.title === x.title &&
          o.detail === x.detail &&
          o.refs.join() === x.refs.join(),
      )
      return { ...x, id: uid(), resolution: previous?.resolution, child: previous?.child }
    })
    if (c.template === 'work' && !c.room)
      for (const prior of c.cards || []) {
        if (
          prior.type === 'review' &&
          !prior.resolution &&
          !cards.some(
            (k) =>
              k.type === 'review' &&
              k.title === prior.title &&
              k.detail === prior.detail &&
              k.refs.join() === prior.refs.join(),
          )
        )
          cards.push({ ...prior, carried: true })
      }
    c.cards = cards
    c.resultsRevision = c.revision
    c.status =
      c.template === 'work' || cards.some((k) => k.type === 'review' && !k.resolution) ? 'review' : 'open'
    // Exact quotes remain local to the case. Never publish inferences by default.
    for (const ref of new Set(cards.flatMap((k) => k.refs))) {
      const s = c.sources.find((s) => s.id === ref)
      if (s && !data.notes.some((n) => n.kind === 'quote' && n.caseId === c.id && n.refs[0] === ref)) {
        note({ title: ref + ' · ' + s.who, body: s.line, kind: 'quote', caseId: c.id, refs: [ref] })
      }
    }
    if (result.bundleChanges?.length && c.bundle) {
      r.bundleChanges = result.bundleChanges
        .filter(
          (x) =>
            c.bundle.files.some((f) => f.path === x.path) &&
            typeof x.body === 'string' &&
            x.body.length <= 24000,
        )
        .map(({ path, body }) => ({ path, body }))
    }
    delete result.bundleChanges
    r.result = result
    if (c.file && result.fileBody != null && c.file.body !== result.fileBody) {
      r.fileChange = { base: c.file.version, body: result.fileBody }
    }
    delete result.fileBody
    r.status = 'done'
    r.finished = now()
    audit(c, `运行完成 · ${result.ids.length} 名成员 · ${cards.length} 条结果`)
    notify(data, (c.room ? '新回复 · ' : '运行完成 · ') + c.title, c.id, c.room ? 'chat' : 'issue')
    if (
      result.suggestion &&
      c.template === 'work' &&
      !c.room &&
      !data.notes.some((n) => n.caseId === c.id && n.body === result.suggestion.detail)
    ) {
      const s = result.suggestion
      const n = note({
        title: s.title,
        body: s.detail,
        kind: 'method',
        refs: s.refs || [],
        caseId: c.id,
        state: 'pending',
      })
      r.candidate = n.id
      notify(data, '待审核知识 · ' + n.title, n.id, 'note')
    }
    persist()
  }
  if (!raw && !options.empty) {
    for (const [title, body] of seedNotes) note({ title, body, kind: 'method', sample: true })
    options.seeding = true
    update({ action: 'create', ...sample })
    options.seeding = false
  }
  upgrade(data, options.empty)
  initOps(data)
  for (const r of data.runs.filter(busy)) {
    if (r.engine === 'local') r.status = 'queued'
    else {
      r.status = 'failed'
      r.error = '服务已重启，为避免重复计费请手动重跑'
      r.finished = now()
      item(r.caseId).status = 'open'
    }
  }
  persist()
  return {
    get data() {
      return data
    },
    item,
    persist,
    checkActive,
    update,
    finish,
    close: () => db.close(),
  }
}
