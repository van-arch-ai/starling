import { checkUse, isBlocked, available } from './collaboration.mjs'
import { knowledgeScope, mayUse } from './access.mjs'
import { ops, beforeDone, initialized, workflow } from './ops.mjs'
import { randomUUID } from 'node:crypto'
import { messages } from './rules.mjs'
const uid = () => randomUUID().slice(0, 12),
  now = () => new Date().toISOString()
const need = (ok, message = '请检查填写的内容') => {
  if (!ok) throw Error(message)
}
function str(x, max = 100, optional = false) {
  const s = typeof x === 'string' ? x.trim() : ''
  need((s || optional) && s.length <= max, '请检查必填项和长度限制（最多 ' + max + ' 字）')
  return s
}
const states = {
  open: '待处理',
  working: '进行中',
  review: '待评审',
  blocked: '受阻',
  done: '已完成',
  backlog: '储备',
}
const priority = ['紧急', '高', '普通', '低', '无']
export function notify(d, title, id, kind = 'issue') {
  d.inbox.unshift({ id: uid(), title, link: id, kind, time: now(), read: false })
}
export function upgrade(d, empty) {
  if (d.schema >= 2) return
  d.schema = 2
  d.workspace = '合聚变'
  d.people = []
  d.views = []
  d.inbox = []
  d.timers = []
  d.skills = [
    {
      id: 'accept',
      name: '验收清单',
      body: '覆盖正常、边界及失败场景。每项说明前置条件、操作与可验证的预期结果。标明未验证项。',
    },
    { id: 'split', name: '需求拆解', body: '把目标拆成可独立交付的步骤，列出每步输入、产出与依赖。' },
    { id: 'evidence', name: '来源核对', body: '把事实和推断分开。核对材料出处，保留例外和冲突。' },
  ]
  d.agents.push(
    ...[
      [
        'lead',
        'Aria',
        '产品经理',
        '需求 产品 原型 规划 用户',
        '澄清目标，拆分交付物，列出可检查的完成标准。',
        'split',
      ],
      [
        'build',
        'Forge',
        '工程师',
        '代码 开发 接口 前端 性能',
        '给出可落地的工程实现和代码，明确变更边界及验证方式。',
        'split',
      ],
      [
        'qa',
        'Scout',
        '测试工程师',
        '验收 测试 回归 质量',
        '寻找遗漏场景，设计可复现的测试用例。',
        'accept',
      ],
      [
        'design',
        'Iris',
        '设计师',
        '体验 界面 交互 设计',
        '提出具体交互和状态设计，关注可访问性。',
        'split',
      ],
    ]
      .filter(([, name]) => !d.agents.some((a) => a.name === name))
      .map(([id, name, role, skills, desc, skill]) => ({ id, name, role, skills, desc, tools: [skill] })),
  )
  d.squads = [
    {
      id: 'graph',
      name: '产品评审组',
      mode: 'squad',
      pooling: 'mean',
      members: ['plan', 'doubt', 'method'],
      desc: '分别从目标、风险和可复用经验出发，交叉评审方案，给出建议和仍需确认的问题。',
    },
    {
      id: 'delivery',
      name: '研发小队',
      mode: 'leader',
      pooling: 'mean',
      members: ['lead', 'build', 'qa'].filter((id) => d.agents.some((a) => a.id === id)),
      desc: '产品经理牵头，工程师评估实现，测试工程师检查验收覆盖面，由队长整合交付。',
    },
  ]
  d.projectInfo = d.projects.map((name) => ({ name, desc: '', id: uid(), created: now() }))
  for (const c of d.cases) {
    c.assignee = c.owner === d.person ? 'me' : ''
    c.comments = []
    c.links = []
    c.updated = c.history[0]?.time || c.created
    c.template = 'discussion'
  }
  if (empty || d.cases.some((c) => !c.sample) || !d.cases.length) return
  const addProject = (name, desc) => {
    if (!d.projects.includes(name)) {
      d.projects.push(name)
      d.projectInfo.push({ id: uid(), name, desc, created: now(), sample: true })
    }
  }
  addProject('工作台 2.0', '规划新工作台的首个可交付版本。')
  addProject('开放平台', '维护公开 API、开发者文档与接入体验。')
  const sample = [
    [
      '配置 Webhook 的退避重试策略',
      '失败时按指数退避重试，保留请求记录，并提供重放入口。',
      'done',
      1,
      'build',
      '普通',
      '后端',
    ],
    [
      '补齐移动端任务详情空状态',
      '覆盖未分派、无描述和没有关联项目的状态。',
      'review',
      0,
      'design',
      '普通',
      '设计',
    ],
    [
      '确认迁移窗口及回滚负责人',
      '等待客户确认维护窗口，明确数据回退的触发条件。',
      'blocked',
      2,
      'me',
      '高',
      '交付',
    ],
    [
      '为任务列表增加多选操作',
      '支持跨分组多选，批量修改优先级和负责人，失败时保留选择。',
      'working',
      0,
      'build',
      '普通',
      '前端',
    ],
    [
      '编写开发者接入指南',
      '写一份从获取测试凭证到完成首个接口调用的快速入门。',
      'open',
      1,
      'method',
      '低',
      '文档',
    ],
    [
      '检查消息通知的重复投递',
      '在弱网和重连时复现重复通知，记录触发条件及日志。',
      'review',
      0,
      'qa',
      '高',
      '测试',
    ],
    [
      '评估搜索结果的相关性',
      '对比精确命中和语义匹配的排序。验收时必须包含无结果和多语言查询。',
      'working',
      0,
      'graph',
      '普通',
      '研究',
    ],
    [
      '梳理客户迁移的验收清单',
      '核对字段、历史记录和权限映射，记录每一步的检查方法。',
      'open',
      2,
      'me',
      '普通',
      '交付',
    ],
    [
      '确定 API v2 的兼容范围',
      '需确认旧版客户端是否保留 90 天兼容期。',
      'blocked',
      1,
      'lead',
      '普通',
      '接口',
    ],
    [
      '统一按钮和快捷键的交互反馈',
      '检查禁用、等待及失败重试三个状态，覆盖键盘操作。',
      'review',
      0,
      'design',
      '普通',
      '体验',
    ],
    [
      '支持按项目导出任务明细',
      '支持 CSV 导出，保留当前筛选条件。验收时核对逗号、换行与中文。',
      'working',
      0,
      'delivery',
      '高',
      '功能',
    ],
    [
      '设计新成员首次加入的引导流程',
      '从加入工作区到接手第一个任务，列出必要步骤和容易放弃的位置。',
      'open',
      0,
      'design',
      '普通',
      '体验',
    ],
    [
      '为批量接口补充幂等性测试',
      '模拟客户端重复提交与超时重试，验证不会创建重复记录。',
      'working',
      1,
      'qa',
      '高',
      '测试',
    ],
    [
      '评审新版工作台的权限方案',
      '目标是让项目成员共享任务视图。外部成员只能看自己参与的任务。\n待确认是否允许外部成员导出附件。\n验收要求覆盖邀请、移除与重新加入。',
      'open',
      0,
      'graph',
      '高',
      '需求',
    ],
  ]
  for (const [i, [title, intent, status, project, who, pri, label]] of sample.entries()) {
    const time = new Date(Date.now() - (sample.length - i) * 180000).toISOString()
    const assignee =
      d.agents.some((a) => a.id === who) || ['me', 'delivery', 'graph'].includes(who) ? who : 'me'
    d.cases.unshift({
      id: 'ST-' + (d.cases.length + 1),
      title,
      intent,
      project: ['工作台 2.0', '开放平台', '客户迁移'][project],
      status,
      assignee,
      priority: pri,
      label,
      created: time,
      updated: time,
      sample: true,
      revision: 1,
      sources: messages(intent),
      comments: [],
      links: [],
      history: [{ time, text: '创建任务' }],
      decisions: [],
      template: 'work',
    })
  }
  d.projectInfo.sort((a, b) => Number(!!b.sample) - Number(!!a.sample))
  d.projects = d.projectInfo.map((x) => x.name)
}
export function studio(d, p, { audit, run, busy, active, item, actor }) {
  const author = actor.id === 'me' ? d.person : actor.name
  const get = (list, id = p.id) => list.find((x) => x.id === id)
  const validWho = (id) =>
    !id ||
    id === 'me' ||
    get([...d.agents, ...d.people.filter((x) => x.role !== 'removed'), ...d.squads], id)
  const assignee = (id) => {
    need(validWho(id), '负责人不存在')
    checkUse(d, id, actor.id)
    return id || ''
  }
  const c = item(p.id)
  const project = (name) => {
    need(!name || d.projects.includes(name), '项目不存在')
    return name || ''
  }
  function setup(x) {
    const who = get(d.agents, x),
      s = get(d.squads, x)
    need(who || s, '请指派给一个 Agent 或小队')
    return s
      ? {
          mode: s.mode,
          members: s.members,
          pooling: s.pooling,
          squad: s.id,
          instruction: s.desc,
          limit: s.limit,
        }
      : { mode: 'single', members: [who.id] }
  }
  function dispatch(t, params) {
    const target = params.target || t.assignee
    checkUse(d, target, actor.id)
    const config = setup(target)
    const ids = [
      ...new Set([
        ...(t.links || []),
        ...(d.projectInfo.find((x) => x.name === t.project)?.resources?.notes || []),
        ...(get(d.squads, target)?.library || []),
        ...config.members.flatMap((i) => get(d.agents, i)?.library || []),
      ]),
    ]
    const knowledge =
      params.knowledge ||
      (params.engine && params.engine !== 'local'
        ? []
        : ids
            .map((id) => get(d.notes, id))
            .filter(
              (n) => n?.state === 'active' && n.feedback.find((f) => f.caseId === t.id)?.value !== '例外',
            )
            .slice(0, 3)
            .map((n) => ({ id: n.id, revision: n.revision })))
    const pr = d.projectInfo.find((x) => x.name === t.project)
    const flow = workflow(d, t)
    if (flow?.origin)
      need(
        d.notes.some(
          (n) => n.id === flow.origin.id && n.revision === flow.origin.revision && n.state === 'active',
        ),
        '工作流来源已停用或升级，请先在工作流管理中复核',
      )
    const step = flow?.steps[t.step || 0]
    const instruction = [config.instruction, pr?.desc, step?.instruction].filter(Boolean).join('\n')
    return run(t, {
      ...config,
      instruction,
      knowledge,
      engine: params.engine,
      approve: params.approve,
      target,
      worker: params.worker,
    })
  }
  function props(t, fields) {
    if ('status' in fields) {
      need(Object.hasOwn(states, fields.status), '未知状态')
      need(
        fields.status !== 'done' || !t.cards?.some((x) => x.type === 'review' && !x.resolution),
        '请先在任务中处理分歧',
      )
      if (fields.status === 'done') beforeDone(d, t)
      t.status = fields.status
      if (t.status !== 'backlog') delete t.duplicate
    }
    if ('priority' in fields) {
      need(priority.includes(fields.priority))
      t.priority = fields.priority
    }
    if ('label' in fields) t.label = str(fields.label, 48, true)
    if ('due' in fields) {
      need(
        !fields.due ||
          (/^\d{4}-\d{2}-\d{2}$/.test(fields.due) && Number.isFinite(Date.parse(fields.due))),
      )
      t.due = fields.due
    }
    if ('project' in fields && fields.project !== t.project) {
      if (t.id && item(t.id)) {
        const old = d.projectInfo.find((a) => a.name === t.project),
          next = d.projectInfo.find((a) => a.name === fields.project)
        need(!(old?.private || next?.private), '私有项目任务不可直接跨项目移动')
        need(
          !t.depends?.length && !t.related?.length && !d.cases.some((x) => x.depends?.includes(t.id)),
          '请先解除跨项目关系',
        )
        need(!t.parent && !d.cases.some((x) => x.parent === t.id), '请先解除父子任务关系')
        need(
          !t.bundle && !t.documents?.some((id) => d.docs.find((x) => x.id === id)?.project),
          '请先解除项目文档或仓库绑定',
        )
      }
      t.project = project(fields.project)
      t.step = 0
    }
    if ('assignee' in fields) {
      t.assignee = assignee(fields.assignee)
      t.assignedBy = actor.id
    }
    if ('title' in fields) t.title = str(fields.title)
    if ('intent' in fields) {
      const text = str(fields.intent, 16000, true)
      if (text !== t.intent) {
        t.intent = text
        if (!t.current && !t.sources.length) t.sources = messages(text || t.title)
        else if (text) t.sources.push(...messages('更新说明 · ' + text, t.sources.length))
      }
      if (!t.sources.length) t.sources = messages(t.title)
    }
    if ('documents' in fields) {
      need(
        Array.isArray(fields.documents) &&
          fields.documents.length <= 3 &&
          fields.documents.every((id) =>
            d.docs.some(
              (x) => x.id === id && !x.deleted && !x.personal && (!x.project || x.project === t.project),
            ),
          ),
        '请选择至多三份同项目文档',
      )
      t.documents = fields.documents
    }
    if ('links' in fields) {
      need(
        Array.isArray(fields.links) &&
          fields.links.length <= 3 &&
          fields.links.every((id) =>
            d.notes.some(
              (n) => mayUse(d, n, t) && n.state === 'active' && n.kind !== 'quote' && n.id === id,
            ),
          ),
        '请选择最多 3 条有效知识',
      )
      t.links = [...new Set(fields.links)]
    }
    need(
      t.sources.length <= 200 && t.sources.reduce((v, s) => v + s.line.length, 0) <= 50000,
      '最多 200 行、50000 字材料',
    )
  }
  const auto = (t) =>
    d.autoDispatch &&
    !t.room &&
    !t.archived &&
    !isBlocked(d, t) &&
    !['done', 'backlog', 'blocked'].includes(t.status) &&
    [...d.squads, ...d.agents].some((a) => a.id === t.assignee)
  function create(input) {
    const t = {
      id: 'ST-' + (d.cases.length + 1),
      created: now(),
      status: 'open',
      priority: '普通',
      assignee: '',
      project: '',
      revision: 1,
      sources: [],
      links: [],
      comments: [],
      history: [],
      decisions: [],
      template: input.template === 'discussion' ? 'discussion' : 'work',
    }
    const base = d.projectInfo.find((x) => x.name === input.project)?.resources
    if (base && !input.documents)
      t.documents = base.docs.filter((id) => d.docs.some((doc) => doc.id === id && !doc.deleted))
    props(t, { ...input, title: input.title, intent: input.intent || '' })
    t.creator = actor.id
    t.watchers = [actor.id]
    initialized(d, t)
    if (t.assignee) checkUse(d, t.assignee, actor.id)
    if (input.parent) {
      need(item(input.parent) && !item(input.parent).archived, '父任务不存在')
      need(t.project === item(input.parent).project, '子任务应在父任务所属项目创建')
      t.parent = input.parent
      audit(item(input.parent), '添加子任务 ' + t.id + ' · ' + t.title)
    }
    if (input.room) t.room = true
    if (input.timer) t.timer = input.timer
    d.cases.unshift(t)
    audit(t, t.room ? '创建会话' : '创建任务')
    if (input.dispatch) dispatch(t, input)
    else if (!input.noAuto && auto(t)) dispatch(t, { engine: 'local' })
    if (!t.room && t.assignee && t.assignee !== actor.id) notify(d, '新分派 · ' + t.title, t.id)
    return t.id
  }
  const editable = (x) => {
    need(x, '任务不存在')
    need(!busy(active(x)), '请等待运行结束或停止运行')
    if (p.updated) need(x.updated === p.updated, '任务已变化，请刷新后重试')
  }
  switch (p.action) {
    case 'issue':
      return create(p)
    case 'change':
    case 'bulk': {
      const list = p.action === 'change' ? [p.id] : p.ids
      need(Array.isArray(list) && list.length && list.length <= 200)
      for (const id of list) {
        const x = item(id)
        editable(x)
        const k = p.fields
        const wasDeferred = ['blocked', 'backlog'].includes(x.status)
        const before = x.assignee
        props(x, k)
        if (
          k.intent !== undefined ||
          k.title !== undefined ||
          k.documents !== undefined ||
          k.links !== undefined
        )
          x.revision++
        const who = [...d.people, ...d.agents, ...d.squads].find((a) => a.id === x.assignee)
        audit(
          x,
          '更新' +
            Object.keys(k)
              .map(
                (key) =>
                  ({
                    title: '标题',
                    intent: '描述',
                    status: '状态为「' + states[x.status] + '」',
                    assignee: '负责人为「' + (who?.name || (x.assignee ? d.person : '未分派')) + '」',
                    priority: '优先级为「' + x.priority + '」',
                    project: '项目',
                    label: '标签',
                    due: '截止日',
                    links: '关联知识',
                  })[key],
              )
              .filter(Boolean)
              .join('、'),
        )
        if (p.dispatch) dispatch(x, p)
        else if ((before !== x.assignee || wasDeferred) && auto(x)) dispatch(x, { engine: 'local' })
        if (k.assignee || k.status)
          notify(d, (k.assignee ? '分派更新 · ' : '状态更新 · ') + x.title, x.id)
      }
      return
    }
    case 'dispatch':
      editable(c)
      return dispatch(c, p).id
    case 'file': {
      editable(c)
      need(!c.archived && c.template === 'work', '请在普通任务中添加文件')
      const name = str(p.name, 120)
      need(
        !/[\\/<>:"|?*\u0000-\u001f]/.test(name) &&
          !name.startsWith('.') &&
          /\.(txt|md|diff|patch|js|jsx|ts|tsx|css|json|csv|html|py|go|java|rs|sql|yaml|yml|xml|c|cpp|h)$/i.test(
            name,
          ),
        '请选择带扩展名的文本或代码文件',
      )
      need(
        typeof p.body === 'string' &&
          p.body.length > 0 &&
          p.body.length <= 24000 &&
          !p.body.includes('\0'),
        '请选择 24000 字以内的文本文件',
      )
      need(!c.file || c.file.version === p.base, '文件版本已变化')
      need(!c.file || c.file.name === name, '每个任务关联一个工作文件')
      c.file = {
        name,
        version: (c.file?.version || 0) + 1,
        body: p.body,
        history: c.file ? [{ version: c.file.version, body: c.file.body }, ...c.file.history] : [],
      }
      c.revision++
      audit(c, '添加工作文件 · ' + name + ' v' + c.file.version)
      return
    }
    case 'fileReview': {
      editable(c)
      const r = get(d.runs, p.run)
      need(r?.caseId === c.id && r.fileChange && !r.fileDecision, '变更不存在或已处理')
      if (p.accept === true) {
        need(
          c.file.version === r.fileChange.base && c.revision === r.revision,
          '工作文件或任务已变化，请重新运行',
        )
        need(!c.cards?.some((x) => x.type === 'review' && !x.resolution), '请先处理分歧')
        c.file.history.unshift({ body: c.file.body, version: c.file.version })
        c.file.version++
        c.file.body = r.fileChange.body
        c.revision++
      }
      r.fileDecision = { accepted: p.accept === true, at: now(), person: d.person }
      audit(c, (p.accept ? '采纳' : '拒绝') + '文件建议 · ' + c.file.name)
      return
    }
    case 'reply': {
      editable(c)
      const body = str(p.body, 12000)
      const refs = messages(body, c.sources.length)
      c.sources.push(...refs)
      props(c, {})
      c.revision++
      const entry = {
        body,
        id: uid(),
        uid: actor.id,
        replyTo: c.comments.some((m) => m.id === p.replyTo) ? p.replyTo : undefined,
        who: author,
        time: now(),
        refs: refs.map((s) => s.id),
        file: str(p.file, 160, true),
      }
      c.comments.push(entry)
      audit(c, entry.file ? '添加附件 · ' + entry.file : c.room ? '发送消息' : '添加评论')
      if (p.target || c.room) entry.run = dispatch(c, p).id
      if (!c.room) {
        for (const id of new Set([
          ...(c.watchers || []),
          c.assignee,
          ...d.people.filter((x) => body.includes('@' + x.name)).map((x) => x.id),
        ])) {
          if (id && id !== actor.id) {
            notify(d, author + ' 评论了 ' + c.title, c.id)
            d.inbox[0].for = id
          }
        }
      }
      return entry.run
    }
    case 'manageProject': {
      const name = str(p.name, 32),
        desc = str(p.desc, 2000, true),
        prior = get(d.projectInfo)
      need(!d.projectInfo.some((x) => x.name === name && x !== prior), '项目名已使用')
      if (prior) {
        for (const x of [...d.cases, ...d.timers, ...d.views, ...d.docs, ...d.notes, ...d.channels])
          if (x.project === prior.name) x.project = name
        Object.assign(prior, { name, desc })
      } else d.projectInfo.unshift({ name, desc, id: uid(), created: now() })
      d.projects = d.projectInfo.map((x) => x.name)
      return prior?.id || d.projectInfo[0].id
    }
    case 'saveAgent':
    case 'squad':
    case 'skill':
    case 'member': {
      const list = { saveAgent: d.agents, squad: d.squads, member: d.people, skill: d.skills }[p.action]
      const old = get(list)
      need(!p.id || old, '成员或资源不存在')
      const name = str(p.name, 28)
      need(
        ![...list, ...(list === d.skills ? [] : [...d.people, ...d.agents, ...d.squads])].some(
          (x) => x !== old && x.name === name,
        ),
        '名称已被使用',
      )
      const obj = { name, id: old?.id || uid(), created: old?.created || now() }
      if (list === d.agents || list === d.squads) {
        const library = p.library || []
        need(
          Array.isArray(library) &&
            library.length <= 3 &&
            library.every((k) =>
              d.notes.some(
                (n) => !knowledgeScope(d, n) && n.id === k && n.kind !== 'quote' && n.state === 'active',
              ),
            ),
          '请选择最多 3 条已发布知识',
        )
        obj.library = library
      }
      if (list === d.agents) {
        need((p.tools || []).every((i) => get(d.skills, i)))
        Object.assign(obj, {
          role: str(p.role, 40),
          desc: str(p.desc, 4000),
          skills: str(p.skills, 200, true),
          tools: p.tools || [],
        })
      }
      if (list === d.skills) obj.body = str(p.body, 4000)
      if (list === d.skills && p.origin && !old) {
        const n = get(d.notes, p.origin)
        need(
          n?.kind !== 'quote' &&
            n?.state === 'active' &&
            !knowledgeScope(d, n) &&
            n.revision === p.revision,
          '知识版本已变，请重新审核',
        )
        obj.origin = { id: n.id, revision: n.revision }
        if (p.agent) {
          const a = get(d.agents, p.agent)
          need(a, '成员不存在')
          ;(a.tools ??= []).push(obj.id)
        }
      }
      if (list === d.people) obj.role = str(p.role, 60, true)
      if (list === d.squads) {
        const members = [...new Set(p.members)],
          mode = p.mode === 'leader' ? 'leader' : 'squad'
        need(
          members.length >= (mode === 'leader' ? 2 : 3) &&
            members.length <= 6 &&
            members.every((i) => get(d.agents, i)),
          '队长模式选 2–6 名 Agent，GoA 选 3–6 名',
        )
        if (mode === 'leader') {
          need(members.includes(p.lead), '请在成员中选队长')
          members.splice(members.indexOf(p.lead), 1)
          members.unshift(p.lead)
        }
        Object.assign(obj, {
          mode,
          members,
          desc: str(p.desc, 4000),
          pooling: p.pooling === 'max' ? 'max' : 'mean',
          limit: mode === 'squad' && p.limit === '3' ? 3 : members.length,
        })
      }
      if (!old && (list === d.agents || list === d.squads))
        Object.assign(obj, { owner: actor.id, access: 'team' })
      if (old) Object.assign(old, obj)
      else list.unshift(obj)
      return obj.id
    }
    case 'view': {
      const v = {
        name: str(p.name, 36),
        id: uid(),
        project: project(p.project),
        assignee: assignee(p.assignee),
        priority: str(p.priority, 5, true),
        query: str(p.query, 100, true),
        status: str(p.status, 12, true),
      }
      d.views.push(v)
      return v.id
    }
    case 'remove': {
      const list = {
        timer: d.timers,
        workflow: d.workflows,
        view: d.views,
        skill: d.skills,
        squad: d.squads,
        agent: d.agents,
        member: d.people,
        project: d.projectInfo,
      }[p.kind]
      need(list && get(list), '记录不存在')
      if (list === d.workflows)
        need(!d.projectInfo.some((x) => x.workflow === p.id), '请先在项目设置中解除工作流绑定')
      if (list === d.people) need(!get(list).account, '登录成员请在访问管理中调整权限')
      if (list === d.skills)
        need(!d.agents.some((a) => a.tools?.includes(p.id)), '请先从 Agent 移除此技能')
      if (list === d.projectInfo) {
        const n = get(list).name
        need(
          ![...d.cases, ...d.timers, ...d.views, ...d.docs, ...d.notes, ...d.channels].some(
            (x) => x.project === n,
          ),
          '项目仍有关联任务、视图或自动化',
        )
        d.projects = d.projects.filter((x) => x !== n)
      }
      if ([d.squads, d.agents, d.people].includes(list))
        need(
          !d.workflows.some((f) => f.steps.some((s) => s.who === p.id)) &&
            !d.wakes.some((w) => w.agent === p.id) &&
            ![...d.cases, ...d.views, ...d.timers, ...d.channels].some((x) => x.assignee === p.id) &&
            !d.squads.some((s) => s.members.includes(p.id)) &&
            !d.runs.some((r) => r.members?.includes(p.id) || r.ids?.includes(p.id)),
          '仍有任务、小队或运行记录关联该成员',
        )
      list.splice(list.indexOf(get(list)), 1)
      return
    }
    case 'resumeDependency': {
      editable(c)
      if (isBlocked(d, c) || c.archived || ['done', 'backlog'].includes(c.status)) return
      if (
        auto(c) &&
        available(d, get([...d.agents, ...d.squads], c.assignee), c.assignedBy || c.creator || 'me')
      )
        dispatch(c, { engine: 'local' })
      notify(d, '前置任务已完成 · ' + c.title, c.id)
      return c.id
    }
    case 'settings':
      d.person = str(p.person, 20)
      d.workspace = str(p.workspace, 28)
      d.hideExamples = !!p.hideExamples
      d.autoDispatch = !!p.autoDispatch
      return
    default:
      return ops(d, p, {
        actor,
        c,
        editable,
        props,
        create,
        assignee,
        project,
        dispatch,
        audit,
        item,
        notify,
        busy,
        active,
        messages,
        reply: (q, a) => studio(d, q, { audit, run, busy, active, item, actor: a }),
      })
  }
}
