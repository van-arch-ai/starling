import { randomBytes, createHash } from 'node:crypto'
const must = (value, msg) => {
  if (!value) throw Error(msg)
}
const key = (x) => createHash('sha256').update(String(x)).digest('hex')
const text = (s, n) =>
  String(s ?? '')
    .trim()
    .slice(0, n)
const providers = ['generic', 'slack', 'telegram', 'lark', 'dingtalk', 'wechat']
export function decodeEvent(provider, p) {
  let event, thread, body, author, room
  if (provider === 'slack') {
    const e = p.event || p
    must(!e.bot_id && !e.subtype, '仅接收用户文本消息')
    event = p.event_id || e.ts
    thread = e.thread_ts || e.ts
    body = e.text
    author = e.user
    room = e.channel
  } else if (provider === 'telegram') {
    const m = p.message || p.edited_message || {}
    must(!m.from?.is_bot, '已跳过机器人消息')
    event = p.update_id ?? m.message_id
    thread = m.message_thread_id ?? m.reply_to_message?.message_id ?? m.message_id
    body = m.text
    author = m.from?.username || m.from?.first_name
    room = m.chat?.id
  } else if (provider === 'lark') {
    const { message: m = {}, sender } = p.event || {}
    must(sender?.sender_type !== 'app' && m.message_type === 'text', '仅接收用户文本消息')
    event = p.header?.event_id || m.message_id
    thread = m.root_id || m.message_id
    room = m.chat_id
    author = sender?.sender_id?.open_id
    try {
      body = JSON.parse(m.content).text
    } catch {
      throw Error('消息格式无效')
    }
  } else if (provider === 'dingtalk') {
    event = p.msgId
    room = p.conversationId
    thread = p.threadId || event
    author = p.senderNick
    body = p.text?.content
  } else if (provider === 'wechat') {
    event = p.MsgId
    room = p.FromUserName
    thread = p.ThreadId || event
    author = p.FromUserName
    body = p.Content
  } else {
    ;({ event, thread, room, author, body } = p)
  }
  must(
    typeof body === 'string' && body.trim() && body.length <= 4000 && text(event, 120),
    '需要有效事件编号及 1–4000 字消息',
  )
  const roomName = text(room, 160)
  return {
    event: key(JSON.stringify([roomName, event])),
    thread: key(JSON.stringify([roomName, thread || event])),
    body: body.trim(),
    author: text(author, 60) || '外部用户',
  }
}
export function channelAction(d, p, { assignee, project, create, actor, reply, busy, active, item }) {
  const c = d.channels.find((x) => x.id === p.id)
  const issueToken = (c) => {
    const s = randomBytes(32).toString('base64url')
    c.digest = key(s)
    return { id: c.id, secret: s }
  }
  if (p.action === 'channel') {
    must(actor.role === 'owner' && !actor.api, '仅所有者可配置渠道')
    if (p.op === 'create') {
      const name = text(p.name, 40),
        provider = p.provider
      must(
        name && providers.includes(provider) && !d.channels.some((x) => x.name === name),
        '检查名称与来源，不能重名',
      )
      const who = assignee(p.assignee)
      must(!who || [...d.squads, ...d.agents].some((a) => a.id === who), '请选择 Agent 或小队')
      const x = {
        id: randomBytes(10).toString('hex'),
        name,
        provider,
        assignee: who,
        project: project(p.project),
        enabled: true,
        events: [],
      }
      d.channels.unshift(x)
      return issueToken(x)
    }
    must(c, '找不到渠道')
    if (p.op === 'rotate') return issueToken(c)
    if (p.op === 'toggle') c.enabled = !c.enabled
    else if (p.op === 'delete') d.channels.splice(d.channels.indexOf(c), 1)
    else throw Error('未知操作')
    return c.id
  }
  must(c?.enabled && key(p.secret) === c.digest, '渠道未启用或密钥错误')
  const e = decodeEvent(c.provider, p.payload || {})
  const seen = c.events.find((k) => k.event === e.event)
  if (seen) return seen.issue
  const prev = c.events.find((k) => k.thread === e.thread)
  const t = prev && item(prev.issue)
  const body = '[' + c.name + '] ' + e.author + ' · ' + e.body
  let id
  if (t && !t.archived && t.project === c.project && !['done'].includes(t.status)) {
    must(!busy(active(t)), '关联任务正在运行，请稍后重试同一事件')
    reply(
      { action: 'reply', id: t.id, body, target: c.assignee, engine: 'local' },
      { id: 'external-' + c.id, name: c.name, role: 'member' },
    )
    id = t.id
  } else {
    id = create({
      title: body.slice(0, 96),
      intent: body,
      assignee: c.assignee,
      project: c.project,
      dispatch: !!c.assignee,
      engine: 'local',
    })
    item(id).channel = c.id
  }
  c.events.unshift({ event: e.event, thread: e.thread, issue: id, at: new Date().toISOString() })
  c.events.length = Math.min(c.events.length, 1000)
  return id
}
