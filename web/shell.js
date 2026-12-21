'use strict'
const $ = (q, base = document) => base.querySelector(q),
  $$ = (q, base = document) => [...base.querySelectorAll(q)]
const root = $('#root'),
  modal = $('#modal'),
  toast = $('#toast')
let d,
  route,
  id,
  part,
  notice,
  revision = 0
let layout = localStorage.layout || 'board',
  folded = localStorage.folded === 'yes',
  drawer = false,
  properties = true,
  nav = false,
  filters = {},
  chosen = new Set(),
  expanded = new Set(),
  kbResults = [],
  kbQuery = '',
  kbMode = '',
  health = '',
  kbPage = null,
  searchAction = false
const h = (v = '') =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (k) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[k],
  )
const ico = (name, size = 16) =>
  name ? `<i data-lucide="${name}" width="${size}" height="${size}" aria-hidden="true"></i>` : ''
const btn = (action, body, cls = '', title = '') =>
  `<button type="button" data-do="${h(action)}" class="${cls}" ${title ? `title="${h(title)}" aria-label="${h(title)}"` : ''}>${body}</button>`
const tool = (action, name, title, cls = '') => btn(action, ico(name, 17), 'icon ' + cls, title)
const link = (path, body, cls = '', title = '') =>
  `<a class="${cls}" href="#${h(path)}" title="${h(title)}">${body}</a>`
const tag = (text, cls = '') => `<span class="tag ${cls}">${h(text)}</span>`
const sub = (t, extra = '') => `<div class="section">${h(t)}<span class="sp"></span>${extra}</div>`
const blank = (title, desc = '', action = '', icon = 'inbox') =>
  `<div class="blank">${ico(icon, 30)}<b>${h(title)}</b><p>${h(desc)}</p>${action}</div>`
const head = (title, extra = '') =>
  `<header>${tool('nav', 'menu', '菜单', 'phone')}<div class="crumb">${title}</div><div class="sp"></div>${extra}</header>`
const panel = (heading, extra = '') =>
  `<div class="sidehead">${h(heading)}<div class="sp"></div>${extra}</div>`
const row = (path, name, icon, count = '', active, indent = '') =>
  link(
    path,
    `${icon?.startsWith('<') ? icon : ico(icon, 17)}<span class="cut">${h(name)}</span><small>${count}</small>`,
    `sideitem ${indent} ${(active ?? path === key()) ? 'selected' : ''}`,
    name,
  )
const key = () => [route, id, part].filter(Boolean).join('/')
const by = (arr, v) => arr?.find((x) => x.id === v)
const task = (v) => by(d.cases, v),
  run = (v) => by(d.runs, v),
  note = (v) => by(d.notes, v),
  project = (v) => d.projectInfo.find((p) => p.name === v)
const allPeople = () => [
  { id: 'me', name: d.person, role: '本人' },
  ...d.people.filter((a) => a.role !== 'removed'),
  ...runnable(),
]
const person = (v) => by(allPeople(), v) || robot(v)
const who = (v) => person(v)?.name || '未分派'
const robot = (v) => by(d.agents, v) || by(d.squads, v)
const active = (r) => ['queued', 'running'].includes(r?.status)
const visible = () =>
  d.cases.filter(
    (x) =>
      !x.trashed &&
      !x.runOnly &&
      !x.room &&
      (!project(x.project)?.archived ||
        route === 'project' ||
        route === 'projects' ||
        route === 'archive') &&
      (!d.hideExamples || !x.sample),
  )
const issues = () => visible().filter((x) => !x.archived)
const knowledge = () => d.notes.filter((n) => !d.hideExamples || (!n.sample && !task(n.caseId)?.sample))
const approved = () => knowledge().filter((n) => n.state === 'active' && n.kind !== 'quote')
const statuses = {
  open: '待处理',
  working: '进行中',
  review: '待评审',
  blocked: '受阻',
  done: '已完成',
  backlog: '储备',
}
const priority = ['紧急', '高', '普通', '低', '无'],
  engines = { local: '本机规则', codex: 'Codex CLI', chat: '模型服务' },
  kinds = { squad: 'GoA', leader: '队长制', single: '单 Agent' },
  progress = { running: '运行中', queued: '排队中', cancelled: '已停止', done: '已完成', failed: '失败' }
const stateIcon = (s) =>
  `<span class="status ${s}" title="${statuses[s]}">${ico({ open: 'circle', working: 'circle-dot', review: 'circle-dashed', blocked: 'ban', done: 'circle-check', backlog: 'circle-dashed' }[s], 15)}</span>`
const pri = (p) =>
  `<span class="pri p${priority.indexOf(p)}" title="优先级 · ${p}">${p === '紧急' ? ico('triangle-alert', 14) : p === '无' ? ico('minus', 14) : '<b></b><b></b><b></b>'}</span>`
const folder = (n) =>
  `<span class="folder f${(d.projects.indexOf(n) + 6) % 6}">${ico(['layers-3', 'blocks', 'cloud', 'folder', 'box', 'component'][(d.projects.indexOf(n) + 6) % 6], 14)}</span>`
const names = {
  lead: 'compass',
  build: 'code-xml',
  qa: 'scan-search',
  design: 'pen-tool',
  doubt: 'telescope',
  proof: 'glasses',
  scope: 'origami',
  method: 'book',
  plan: 'waypoints',
}
function av(v, large = false) {
  const a = person(v),
    s = by(d.squads, v),
    i = allPeople().findIndex((x) => x.id === v)
  return `<span title="${h(who(v))}" class="av ${large ? 'big' : ''} ${s ? 'team' : !a ? 'none' : robot(v) ? 'a' + (i % 8) : 'human'}">${!a ? ico('circle-user-round', large ? 25 : 16) : s ? ico(s.mode === 'leader' ? 'panels-top-left' : 'network', large ? 26 : 13) : robot(v) ? ico(names[v] || 'bot', large ? 25 : 13) : h(a.name.slice(0, 1))}</span>`
}
const faces = (arr) =>
  `<span class="faces">${arr
    .slice(0, 5)
    .map((id) => av(id))
    .join('')}</span>`
const fmt = (s) =>
  s
    ? new Date(s).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—'
const ago = (s) => {
  const m = Math.floor((Date.now() - Date.parse(s)) / 60000)
  return m < 1
    ? '刚刚'
    : m < 60
      ? m + ' 分钟前'
      : m < 1440
        ? Math.floor(m / 60) + ' 小时前'
        : Math.floor(m / 1440) + ' 天前'
}
const time = (s) => `<time title="${fmt(s)}">${ago(s)}</time>`
const rich = (v) =>
  h(v)
    .split('```')
    .map((s, i) =>
      i % 2
        ? '<pre>' + s + '</pre>'
        : s
            .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
            .replace(/^#{1,4} (.+)$/gm, '<strong>$1</strong>')
            .replace(/`([^`\n]+)`/g, '<code>$1</code>'),
    )
    .join('')
const textblock = (v) => `<div class="prose">${rich(v)}</div>`
const inp = (name, label, value = '', placeholder = '', opts = '') =>
  `<label>${h(label)}<input name="${name}" value="${h(value)}" placeholder="${h(placeholder)}" ${opts}></label>`
const area = (name, label, value = '', placeholder = '', rows = 4, opts = '') =>
  `<label>${h(label)}<textarea name="${name}" placeholder="${h(placeholder)}" rows="${rows}" ${opts}>${h(value)}</textarea></label>`
const options = (values, v) =>
  Object.entries(values)
    .map(([k, name]) => `<option value="${h(k)}" ${k === v ? 'selected' : ''}>${h(name)}</option>`)
    .join('')
const select = (name, label, values, v, attrs = '') =>
  `<label>${h(label)}<select name="${name}" ${attrs}>${options(values, v)}</select></label>`
const dict = (items, blank) =>
  Object.fromEntries([
    ...(blank != null ? [['', blank]] : []),
    ...items.map((x) => (typeof x === 'string' ? [x, x] : [x.id, x.name])),
  ])
const check = (k, text, yes = false, v = '1', opt = '') =>
  `<label class="check"><input type="checkbox" name="${k}" value="${h(v)}" ${yes ? 'checked' : ''} ${opt}>${text}</label>`
const cols = (...x) => '<div class="cols">' + x.join('') + '</div>'
const save = (t) => `<button type="submit" class="primary">${h(t)}</button>`
const go = (path) => {
  if (location.hash === '#' + path) paint()
  else location.hash = path
}
function say(msg) {
  clearTimeout(notice)
  toast.textContent = msg
  toast.className = 'on'
  notice = setTimeout(() => (toast.className = ''), 3500)
}
const icons = () => lucide.createIcons({ attrs: { 'stroke-width': 1.8 } })
function dialog(title, body, action = '', submit = '保存', wide = false) {
  modal.className = wide ? 'wide' : ''
  modal.innerHTML = `<form data-form="${h(action)}"><div class="modalhead"><b>${h(title)}</b><div class="sp"></div>${tool('close', 'x', '关闭')}</div><div class="fields">${body}</div><div class="error" role="alert"></div>${action ? `<footer>${btn('close', '取消', 'secondary')}${save(submit)}</footer>` : ''}</form>`
  if (!modal.open) modal.showModal()
  icons()
  $('input:not([type=checkbox]),textarea,select', modal)?.focus()
}
async function api(path, p) {
  const res = await fetch(
    '/api/' + path,
    p
      ? {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Starling': '1',
            'X-Workspace': sessionStorage.space || 'main',
          },
          body: JSON.stringify(p),
        }
      : { headers: { 'X-Workspace': sessionStorage.space || 'main' } },
  )
  const data = await res.json()
  if (!res.ok && (data.login || data.spaces)) {
    if (path === 'live' && liveSession) throw Error('会话失效，请下载草稿后重新登录')
    loginPage(data.error, data.spaces)
    throw Error(data.error)
  }
  if (!res.ok) throw Error(data.error || '请求未完成')
  return data
}
async function refresh(force = false) {
  const seq = ++revision
  const next = await api('state' + (!force && d ? '?after=' + d.rev : ''))
  if (seq !== revision || next.unchanged) return
  if (d && d.account.uid !== next.account.uid) {
    location.reload()
    return
  }
  d = next
  d.shortcuts ??= []
  paint()
}
async function act(action, fields = {}, message = '') {
  const r = await api('action', { action, ...fields })
  await refresh(true)
  if (message) say(message)
  if (['bulk', 'change'].includes(action)) undoToast()
  return r.id
}
const groups = {
  issues: [
    'issues',
    'mine',
    'agentswork',
    'project',
    'projects',
    'view',
    'archive',
    'issue',
    'pinned',
    'recycle',
  ],
  team: [
    'team',
    'agent',
    'squads',
    'squad',
    'members',
    'skills',
    'runtimes',
    'runs',
    'run',
    'stats',
    'errors',
    'archivedAgents',
  ],
  kb: ['kb', 'note', 'review', 'sources', 'trash', 'shared', 'connections'],
  inbox: ['inbox'],
  chat: ['chat'],
  auto: ['auto'],
  docs: ['docs', 'doc'],
  settings: ['settings', 'help', 'access', 'spaces', 'flows', 'keys', 'audit', 'shortcuts'],
}
const section = () => Object.keys(groups).find((k) => groups[k].includes(route)) || 'issues'
function rail() {
  return `<nav>${link('issues', '<img src="/logo.svg" alt="合聚变">', 'brand', '合聚变 · starling')}${[
    ['inbox', 'inbox', '收件箱'],
    ['issues', 'clipboard-check', '任务'],
    ['team', 'bot', '团队'],
    ['chat', 'messages-square', '对话'],
    ['auto', 'zap', '自动化'],
    ['docs', 'files', '文档'],
    ['kb', 'library-big', '知识库'],
  ]
    .map(([k, ic, n]) =>
      link(
        k,
        ico(ic, 20) + n + (k === 'inbox' && unread().length ? `<sup>${unread().length}</sup>` : ''),
        'railitem ' + (section() === k ? 'selected' : ''),
      ),
    )
    .join(
      '',
    )}<div class="sp"></div>${link('help', ico('circle-help', 19), 'icon', '使用帮助')}${link('settings', ico('settings', 19), 'icon', '设置')}${link('access', av(acct().uid), 'icon', '个人资料')}</nav>`
}
function sidebar() {
  if (section() === 'docs') return docSide()
  if (section() === 'issues') return issueSide()
  if (section() === 'team') return teamSide()
  if (section() === 'kb') return kbSide()
  if (route === 'chat') return chatSide()
  if (route === 'auto')
    return (
      panel('自动化', tool('timer', 'plus', '新建自动化')) +
      row('auto', '全部自动化', 'zap', d.timers.length) +
      (isOwner() ? row('auto/channels', '消息渠道', 'messages-square', d.channels?.length) : '') +
      row('auto/wakes', '任务唤醒', 'alarm-clock', d.wakes.filter((w) => w.enabled).length) +
      sub('计划') +
      d.timers.map((t) => row('auto/' + t.id, t.title, t.enabled ? 'clock' : 'pause')).join('')
    )
  if (route === 'inbox')
    return (
      panel('收件箱') +
      row('inbox', '全部通知', 'inbox', d.inbox.length) +
      row('inbox/unread', '未读', 'mail', d.inbox.filter((e) => !e.read).length) +
      row('inbox/later', '稍后提醒', 'alarm-clock') +
      row('inbox/archive', '已归档', 'archive') +
      sub('需要我处理') +
      row('review', '知识审核', 'book-check', knowledge().filter((n) => n.state === 'pending').length) +
      row('mine', '我的任务', 'circle-user')
    )
  return (
    panel('工作区') +
    row('settings', '偏好设置', 'settings') +
    btn('preferences', ico('keyboard') + '个人偏好与快捷键', 'sideitem') +
    row('shortcuts', '快捷操作', 'zap') +
    settingsLinks() +
    row('connections', '知识库连接', 'cable') +
    row('runtimes', '运行环境', 'monitor') +
    row('help', '帮助与快捷键', 'circle-help')
  )
}
function paint(reset = false) {
  if (!d) return
  const positions = {}
  if (!reset)
    for (const x of $$('[data-scroll]')) positions[x.dataset.scroll] = [x.scrollLeft, x.scrollTop]
  const a = document.activeElement
  const input = a?.closest('#root form')?.dataset.form
  const drafts = {}
  if (!reset)
    for (const el of $$('#root form textarea,#root form input:not([type=file]),#root form select'))
      drafts[el.name] = el.value
  const body =
    studioPage() ||
    (section() === 'settings' ? accountPage() : null) ||
    (section() === 'docs'
      ? docPage()
      : section() === 'auto'
        ? automationPage()
        : section() === 'inbox'
          ? inboxPage()
          : section() === 'issues'
            ? workPage()
            : section() === 'kb'
              ? kbView()
              : teamPage())
  document.title =
    (task(id)?.title ||
      { issues: '全部任务', team: '团队', kb: '知识库', auto: '自动化', chat: '对话', inbox: '收件箱' }[
        section()
      ] ||
      '工作区') + ' · 合聚变 · starling'
  root.className = `${folded ? 'fold' : ''} ${nav ? 'mobileopen' : ''} ${properties ? '' : 'noprops'} ${drawer ? 'showprops' : ''}`
  root.innerHTML = `<div class="top">${tool('back', 'arrow-left', '后退')}${tool('forward', 'arrow-right', '前进')}${tool('fold', 'panel-left', '切换侧栏')}${link('spaces', '<b>starling</b><span>' + h(d.workspace) + '</span>' + ico('chevrons-up-down', 13), 'tab', '切换工作区')}<div class="sp"></div>${btn('search', ico('search', 15) + '搜索 <kbd>Ctrl K</kbd>', 'find')}${tool('floating', 'messages-square', '悬浮对话')}${tool('new', 'square-pen', '新建任务 (C)')}</div><div class="desk">${rail()}<div class="surface"><aside data-scroll="side">${sidebar()}</aside><main>${body}</main></div></div>${nav ? btn('nav', '', 'shade', '关闭菜单') : ''}`
  if (window.top === window.self) root.insertAdjacentHTML('beforeend', mobileNav())
  else root.classList.add('embedded')
  root.classList.toggle('compact', !!preferences().compact)
  if (preferences().notify !== false && unread().length)
    document.title = '(' + unread().length + ') ' + document.title
  applyRole()
  for (const el of $$('#root form [name]')) if (Object.hasOwn(drafts, el.name)) el.value = drafts[el.name]
  if (input && a.name) {
    const el = $('#root form [name="' + a.name + '"]')
    el?.focus()
    if (a.selectionStart != null) el?.setSelectionRange(a.selectionStart, a.selectionEnd)
  }
  for (const el of $$('[data-scroll]')) {
    const pos = positions[el.dataset.scroll]
    if (pos) el.scrollTo(...pos)
    else if (el.classList.contains('chatstream')) el.scrollTop = el.scrollHeight
  }
  icons()
}
function locate() {
  if (liveSession && modal.open) {
    liveSession.choose('leaveLive')
    return
  }
  ;[route, id, part] = location.hash.slice(1).split('/')
  if (!route || route === 'case' || !Object.values(groups).flat().includes(route)) {
    route = 'issues'
    id = part = ''
    history.replaceState(null, '', '#issues')
  }
  modal.close()
  nav = false
  drawer = false
  properties = true
  chosen.clear()
  filters = {}
  kbResults = []
  kbQuery = ''
  kbPage = null
  kbMode = ''
  paint(true)
}
