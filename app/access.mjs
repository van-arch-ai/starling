import { available, visibleDoc } from './collaboration.mjs'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { join } from 'node:path'
const derive = promisify(scrypt)
const random = () => randomBytes(32).toString('base64url')
const short = () => randomBytes(10).toString('hex')
const hash = (v) => createHash('sha256').update(v).digest('hex')
const requireThat = (v, msg = '没有此操作权限') => {
  if (!v) throw Error(msg)
}
const validName = (n) => typeof n === 'string' && n.trim() && n.length <= 32 && !/[\u0000-\u001f]/.test(n)
export function directory(dir) {
  const db = new DatabaseSync(join(dir, 'access.sqlite'))
  db.exec(
    'PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS registry(id INTEGER PRIMARY KEY, body TEXT NOT NULL)',
  )
  const initial = { spaces: [{ id: 'main' }], users: [], keys: [], invites: [], sessions: [], version: 0 }
  let a = JSON.parse(
    db.prepare('SELECT body FROM registry WHERE id=1').get()?.body || JSON.stringify(initial),
  )
  const persist = () => {
    a.version++
    db.prepare('INSERT OR REPLACE INTO registry VALUES(1,?)').run(JSON.stringify(a))
  }
  const failures = new Map()
  const user = (id) => a.users.find((x) => x.id === id)
  const role = (u, space) =>
    u?.id === 'me' ? 'owner' : u?.roles && Object.hasOwn(u.roles, space) ? u.roles[space] : undefined
  const secret = (req) =>
    req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7)
      : req.headers.cookie
          ?.split(';')
          .map((x) => x.trim())
          .find((x) => x.startsWith('starling_sid='))
          ?.slice(13)
  function identity(req, space) {
    const value = secret(req)
    if (!value) return !a.users.length ? { id: 'me', role: 'owner', local: true } : null
    const token = hash(value)
    const key = (req.headers.authorization ? a.keys : a.sessions).find(
      (x) => x.token === token && x.expires > Date.now(),
    )
    if (!key || (key.space && space !== key.space)) return null
    const u = user(key.uid)
    return u
      ? { id: u.id, name: u.name, role: role(u, space), api: !!key.space, scope: key.scope, key: key.id }
      : null
  }
  function session(res, u) {
    const secret = random()
    a.sessions = a.sessions.filter((x) => x.expires > Date.now())
    a.sessions.push({ uid: u.id, token: hash(secret), expires: Date.now() + 7 * 86400000 })
    res.setHeader(
      'Set-Cookie',
      'starling_sid=' +
        secret +
        '; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800' +
        (res.socket?.encrypted ? '; Secure' : ''),
    )
    persist()
    return { ok: true, space: u.id === 'me' ? 'main' : Object.keys(u.roles)[0] }
  }
  async function account(p, req, res, host, space, instances) {
    const who = identity(req, space),
      admin = who?.role === 'owner' || who?.role === 'admin'
    const owner = who?.role === 'owner'
    const op = p.op
    requireThat(!who?.api)
    const login = String(p.login || '')
      .trim()
      .toLowerCase()
    if (op === 'logout') {
      const token = hash(secret(req) || '')
      a.sessions = a.sessions.filter((x) => x.token !== token)
      res.setHeader('Set-Cookie', 'starling_sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')
      persist()
      return { ok: true }
    }
    if (['enable', 'login', 'join', 'password'].includes(op)) {
      const password = String(p.password || '')
      requireThat(password.length >= 8 && password.length <= 200, '密码须为 8 至 200 个字符')
      if (op !== 'password')
        requireThat(/^[a-z0-9._-]{2,36}$/.test(login), '用户名可用 2–36 位字母、数字、下划线、点或短横线')
      const old = op === 'password' ? user(who?.id) : a.users.find((x) => x.login === login)
      if (op === 'login' || op === 'password') {
        const ip = req.socket.remoteAddress
        const list = (failures.get(ip) || []).filter((t) => t > Date.now() - 60000)
        requireThat(list.length < 12, '尝试次数过多，请稍后重试')
        list.push(Date.now())
        failures.set(ip, list)
        const computed = await derive(
          op === 'password' ? String(p.current || '') : password,
          old?.salt || random(),
          64,
        )
        requireThat(old && timingSafeEqual(computed, Buffer.from(old.digest, 'hex')), '账号或密码不正确')
        failures.delete(ip)
        if (op === 'login') return session(res, old)
      }
      const salt = random(),
        digest = (await derive(password, salt, 64)).toString('hex')
      if (op === 'password') {
        Object.assign(old, { salt, digest })
        a.sessions = a.sessions.filter((x) => x.uid !== old.id)
        return session(res, old)
      }
      requireThat(!a.users.some((x) => x.login === login), '用户名已使用')
      if (op === 'enable') {
        requireThat(a.users.length === 0, '管理员已初始化')
        const u = {
          id: 'me',
          name: instances.get('main').work.data.person,
          login,
          digest,
          salt,
          roles: {},
        }
        a.users.push(u)
        return session(res, u)
      }
      const inv = a.invites.find(
        (x) => x.token === hash(String(p.code || '').trim()) && x.expires > Date.now(),
      )
      requireThat(inv && instances.has(inv.space), '邀请已失效')
      requireThat(
        !instances
          .get(inv.space)
          .work.data.people.some((x) => x.name === inv.name && x.role !== 'removed'),
        '显示名称已被使用，请重新邀请',
      )
      const u = { id: short(), login, name: inv.name, digest, salt, roles: { [inv.space]: inv.role } }
      const w = instances.get(inv.space).work
      w.data.people.push({ id: u.id, name: u.name, role: inv.role, account: true })
      w.persist()
      a.invites.splice(a.invites.indexOf(inv), 1)
      a.users.push(u)
      return session(res, u)
    }
    requireThat(who?.role && !who.api && instances.has(space) && !instances.get(space).paused)
    const w = instances.get(space).work
    if (op === 'create') {
      requireThat(
        owner &&
          validName(p.name) &&
          ![...instances.values()].some((x) => x.work.data.workspace === p.name.trim()),
        '请使用不同的工作区名称',
      )
      const id = short(),
        s = await host(id)
      s.work.data.workspace = p.name.trim()
      s.work.data.person = w.data.person
      s.work.persist()
      a.spaces.push({ id })
      persist()
      return { id }
    }
    if (op === 'archive' || op === 'restore') {
      requireThat(owner && p.id !== 'main' && instances.has(p.id))
      const s = instances.get(p.id)
      requireThat(
        !s.busy && !s.work.data.runs.some((x) => ['queued', 'running'].includes(x.status)),
        '请等待运行结束',
      )
      const meta = a.spaces.find((x) => x.id === p.id)
      meta.archived = op === 'archive'
      s.paused = meta.archived
      if (meta.archived) {
        a.keys = a.keys.filter((k) => k.space !== p.id)
        a.invites = a.invites.filter((k) => k.space !== p.id)
      }
    } else if (op === 'invite') {
      requireThat(
        admin &&
          a.users.length &&
          validName(p.name) &&
          ['admin', 'member', 'guest'].includes(p.role) &&
          (owner || p.role !== 'admin'),
        '请先开启登录并检查成员信息',
      )
      const code = random()
      a.invites.push({
        id: short(),
        space,
        token: hash(code),
        name: p.name.trim(),
        role: p.role,
        expires: Date.now() + 86400000,
      })
      persist()
      return { code }
    } else if (op === 'role' || op === 'grant') {
      requireThat(owner && p.id !== 'me' && ['member', 'guest', 'admin', 'remove'].includes(p.role))
      const u = user(p.id)
      requireThat(u, '成员不存在')
      let person = w.data.people.find((x) => x.id === p.id)
      if (p.role === 'remove' || p.role === 'guest') {
        a.keys = a.keys.filter((k) => k.uid !== u.id || k.space !== space)
      }
      if (p.role === 'remove') {
        for (const project of w.data.projectInfo)
          if (project.members) project.members = project.members.filter((k) => k !== u.id)
        for (const m of [...w.data.agents, ...w.data.squads]) {
          if (m.allow) m.allow = m.allow.filter((id) => id !== u.id)
          if (m.owner === u.id) {
            m.owner = 'me'
            m.access = 'private'
            m.allow = []
          }
        }
        delete u.roles[space]
        if (person) person.role = 'removed'
      } else {
        u.roles[space] = p.role
        if (person) person.role = p.role
        else w.data.people.push({ id: u.id, name: u.name, role: p.role, account: true })
      }
      if (p.role === 'guest')
        for (const m of [...w.data.agents, ...w.data.squads]) if (m.owner === u.id) m.owner = 'me'
      w.checkActive()
      w.persist()
    } else if (op === 'key') {
      requireThat(
        a.users.length &&
          who.role !== 'guest' &&
          validName(p.name) &&
          ['read', 'tasks', 'worker'].includes(p.scope) &&
          (p.scope !== 'worker' || owner),
        '需要开启登录或选择合适权限',
      )
      const code = random()
      a.keys.push({
        uid: who.id,
        space,
        scope: p.scope,
        name: p.name,
        id: short(),
        token: hash(code),
        expires: Date.now() + 30 * 86400000,
      })
      persist()
      return { code }
    } else if (op === 'revoke') {
      a.keys = a.keys.filter((k) => !(k.space === space && k.id === p.id && (k.uid === who.id || owner)))
      if (admin) a.invites = a.invites.filter((k) => k.space !== space || k.id !== p.id)
    } else throw Error('未知操作')
    persist()
    return { ok: true }
  }
  function context(who, space, all) {
    const admin = ['admin', 'owner'].includes(who.role)
    const current = (x) => x.space === space && x.expires > Date.now()
    const safe = ({ token, ...rest }) => rest
    return {
      space,
      enabled: !!a.users.length,
      role: who.role,
      uid: who.id,
      name: who.name,
      spaces: a.spaces
        .filter((x) =>
          who.api ? x.id === space : who.id === 'me' || (!x.archived && role(user(who.id), x.id)),
        )
        .map((x) => ({ ...x, name: all.get(x.id).work.data.workspace })),
      members: a.users
        .filter((x) => (!who.api && who.id === 'me') || role(x, space))
        .map((x) => ({ id: x.id, name: x.name, role: role(x, space) })),
      invites: admin && !who.api ? a.invites.filter(current).map(safe) : [],
      keys: !who.api
        ? a.keys.filter((k) => current(k) && (k.uid === who.id || who.role === 'owner')).map(safe)
        : [],
    }
  }
  return {
    identity,
    account,
    context,
    get enabled() {
      return !!a.users.length
    },
    get spaces() {
      return a.spaces
    },
    get version() {
      return a.version
    },
    close: () => db.close(),
  }
}
export const canAdmin = (who) => ['owner', 'admin'].includes(who.role)
export const canSee = (p, u) => !p?.private || u.role === 'owner' || p.members?.includes(u.id)
export const canReadCase = (d, t, u) =>
  t &&
  canSee(
    d.projectInfo.find((x) => x.name === t.project),
    u,
  ) &&
  (!t.room || u.role === 'owner' || u.id === (t.creator || 'me'))
export function knowledgeScope(d, n) {
  const t = n.caseId && d.cases.find((x) => x.id === n.caseId)
  if (t?.room) return 'room:' + t.id
  const project = d.projectInfo?.find((x) => x.name === (t?.project || n.project))
  return project?.private ? 'project:' + project.id : ''
}
export function mayUse(d, n, t) {
  const scope = knowledgeScope(d, n)
  return !scope || scope === knowledgeScope(d, { caseId: t.id, project: t.project })
}
export function view(d, u) {
  const all = d.projectInfo.filter((p) => canSee(p, u))
  const allows = (n) => !n || all.some((p) => p.name === n)
  const cases = d.cases.filter((t) => canReadCase(d, t, u))
  const ids = new Set(cases.map((t) => t.id))
  const safeFeedback = (list) => list?.filter((f) => ids.has(f.caseId))
  const notes = d.notes
    .filter((n) => allows(n.project) && (!n.caseId || ids.has(n.caseId)))
    .map((n) => ({
      ...n,
      scope: knowledgeScope(d, n),
      feedback: safeFeedback(n.feedback),
      log: n.log.map((k) => ({ ...k, feedback: safeFeedback(k.feedback) })),
    }))
  const inbox = d.inbox
    .filter(
      (e) =>
        (!e.for || e.for === u.id) &&
        (!['issue', 'chat'].includes(e.kind) || ids.has(e.link)) &&
        (e.kind !== 'auto' || d.timers.some((t) => t.id === e.link && allows(t.project))) &&
        (e.kind !== 'note' || notes.some((n) => n.id === e.link)),
    )
    .map((e) => ({
      ...e,
      ...e.personal?.[u.id],
      personal: undefined,
      read: e.personal?.[u.id]?.read ?? (u.id === 'me' && !!e.read),
    }))
  const projects = all.map((p) => (u.role === 'owner' && !u.api ? p : { ...p, repo: undefined }))
  const pick = (list) =>
    list
      .filter((a) => canAdmin(u) || u.id === (a.owner || 'me') || available(d, a, u.id))
      .map((a) => ({
        ...a,
        canRun: available(d, a, u.id),
        allow: canAdmin(u) || u.id === (a.owner || 'me') ? a.allow : undefined,
      }))
  const undo = d.undos?.[u.id]
  const data = {
    ...d,
    undos: undefined,
    undo:
      undo && undo.expires > Date.now() && undo.records.every((x) => ids.has(x.id))
        ? { id: undo.id, expires: undo.expires }
        : null,
    agents: pick(d.agents),
    squads: pick(d.squads),
    shortcuts: (d.shortcuts || []).filter((x) => x.team || x.uid === u.id),
    channels: u.role === 'owner' && !u.api ? d.channels.map(({ digest, ...ch }) => ch) : [],
    hookLog: undefined,
    events: u.role === 'owner' && !u.api ? d.events : [],
    workers: u.role === 'owner' && !u.api ? d.workers : [],
    inbox,
    projectInfo: projects,
    projects: projects.map((p) => p.name),
    cases,
    notes,
    runs: d.runs
      .filter((r) => ids.has(r.caseId))
      .map((r) =>
        canAdmin(u)
          ? r
          : {
              ...r,
              roster: r.roster?.map((a) => ({ id: a.id, name: a.name, role: a.role })),
              instruction: undefined,
            },
      ),
    views: d.views.filter((v) => allows(v.project)),
    timers: d.timers.filter((t) => allows(t.project)).map(({ hookHash, ...t }) => t),
    docs: (d.docs || []).filter((x) => allows(x.project) && visibleDoc(x, u)),
    workflows: d.workflows || [],
    wakes: (d.wakes || []).filter((x) => ids.has(x.issue) && (!x.target || ids.has(x.target))),
  }
  return data
}
export function authorize(d, u, p) {
  const allowed = (name) => !name || state.projects.includes(name)
  const visible = (id) => !id || state.cases.some((c) => c.id === id)
  const seeNote = (id) => state.notes.some((n) => n.id === id)
  const ordinary = [
    'issue',
    'change',
    'bulk',
    'reply',
    'dispatch',
    'pin',
    'stop',
    'subscribe',
    'read',
    'inbox',
    'note',
    'reaction',
    'commentEdit',
    'relation',
    'advance',
    'wake',
    'cancelWake',
    'doc',
    'docReply',
    'file',
    'archive',
    'view',
    'roomQueue',
    'wakeToggle',
    'custom',
    'retryRun',
    'roomEdit',
    'discard',
    'split',
    'shortcut',
    'useShortcut',
    'accessAgent',
    'duplicate',
    'docFolder',
    'undoChange',
  ]
  if (['channelReceive', 'kbImport', 'roomNext', 'wakeNow', 'resumeDependency'].includes(p.action))
    throw Error('请使用指定入口')
  if (p.worker) requireThat(!u.api && u.role === 'owner')
  if (u.api) {
    requireThat(
      u.scope === 'tasks' &&
        ['issue', 'change', 'reply', 'dispatch', 'doc', 'note', 'useShortcut', 'stop'].includes(
          p.action,
        ) &&
        (!p.engine || p.engine === 'local'),
    )
    if (p.action === 'note') p.draft = true
  }
  if (
    u.role === 'owner' &&
    !p.sourceDoc &&
    !['doc', 'docReply', 'docFolder', 'undoChange'].includes(p.action)
  )
    return
  const state = view(d, u)
  if (p.action === 'undoChange') requireThat(state.undo && state.undo.id === p.id)
  if (p.action === 'docFolder')
    requireThat(Array.isArray(p.ids) && p.ids.every((id) => state.docs.some((x) => x.id === id)))
  if (['doc', 'docReply'].includes(p.action) && p.id) requireThat(state.docs.some((x) => x.id === p.id))
  if (p.sourceDoc) requireThat(state.docs.some((x) => x.id === p.sourceDoc && !x.personal))
  if (u.role === 'owner') return
  if (u.role === 'guest') requireThat(['read', 'inbox'].includes(p.action), '访客仅可查看')
  else
    requireThat(
      ordinary.includes(p.action) ||
        (canAdmin(u) &&
          ['saveAgent', 'squad', 'skill', 'knowledge', 'decide', 'workflow', 'member'].includes(
            p.action,
          )),
    )
  requireThat(!p.engine || p.engine === 'local', '模型与运行环境由所有者授权')
  requireThat(
    allowed(p.project) &&
      allowed(p.fields?.project) &&
      visible(p.parent) &&
      visible(p.other) &&
      visible(p.waitFor),
  )
  if (p.id && p.action === 'note') requireThat(visible(p.id))
  if (p.action === 'member' && p.id) requireThat(!d.people.some((x) => x.account && x.id === p.id))
  if (p.action === 'bulk') requireThat(p.ids.every(visible))
  if (p.id && d.cases.some((c) => c.id === p.id)) requireThat(visible(p.id))
  if (p.action === 'doc' || p.action === 'docReply')
    requireThat(!p.id || state.docs.some((x) => x.id === p.id))
  if (['wakeToggle', 'cancelWake'].includes(p.action)) requireThat(state.wakes.some((x) => x.id === p.id))
  if (p.action === 'manageProject' || p.action === 'remove') requireThat(u.role === 'owner')
  if (p.action === 'note' && !canAdmin(u)) p.draft = true
  if (p.action === 'knowledge') requireThat(seeNote(p.note))
  if (p.note) requireThat(seeNote(p.note))
  for (const v of [
    ...(p.library || []),
    ...(p.links || []),
    ...(p.fields?.links || []),
    ...(p.knowledge || []).map((x) => x.id),
  ])
    requireThat(seeNote(v))
  if (p.action === 'skill' && p.origin) requireThat(seeNote(p.origin))
}
