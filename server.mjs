import { previews } from './app/previews.mjs'
import { liveRoom } from './app/live.mjs'
import { createServer as createHttps } from 'node:https'
import { isIP } from 'node:net'
import { knowledgeScope, mayUse } from './app/access.mjs'
import { gitAction, githubAction } from './app/git.mjs'
import { makePool } from './app/pool.mjs'
import { conditions, hashKey } from './app/ops.mjs'
import { directory, view, authorize, canAdmin } from './app/access.mjs'
import { createServer } from 'node:http'
import { fork } from 'node:child_process'
import { readFile, mkdir } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { openWorkspace, audit, busy, now } from './app/workspace.mjs'
import { findCodex } from './app/provider.mjs'
import { connectKnowledge } from './app/kb.mjs'
import { followUp } from './app/seed.mjs'
import { notify } from './app/studio.mjs'

const home = fileURLToPath(new URL('.', import.meta.url))
const assets = {
  '/': ['desktop.html', 'text/html'],
  ...Object.fromEntries(
    ['shell', 'plus', 'team', 'work', 'library', 'actions', 'events', 'studio', 'sw'].map((n) => [
      '/' + n + '.js',
      [n + '.js', 'text/javascript'],
    ]),
  ),
  '/studio.css': ['studio.css', 'text/css'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/plus.css': ['plus.css', 'text/css'],
  '/desktop.css': ['desktop.css', 'text/css'],
  '/logo.svg': ['logo.svg', 'image/svg+xml'],
  '/icons.js': ['../node_modules/lucide/dist/umd/lucide.min.js', 'text/javascript'],
}
export async function start({
  port = 4387,
  dir = join(home, '.starling'),
  empty = false,
  network,
  knowledgeConfig,
} = {}) {
  const http = createServer()
  http.listen(port, '127.0.0.1')
  await once(http, 'listening')
  const host = '127.0.0.1:' + http.address().port,
    origin = 'http://' + host
  const engines = ['local']
  if (findCodex()) engines.push('codex')
  if (process.env.STARLING_MODEL_URL && process.env.STARLING_MODEL) engines.push('chat')
  await mkdir(dir, { recursive: true })
  const registry = directory(dir)
  const instances = new Map()
  let lan, lanOrigin
  if (network) {
    try {
      if (!registry.enabled) throw Error('请先在本机启用所有者登录，再开启局域网访问')
      const { ip, cert, key, port = 4388 } = network
      if (isIP(ip) !== 4 || ip === '0.0.0.0') throw Error('需要明确的本机 IPv4 地址')
      lan = createHttps({ cert: await readFile(cert), key: await readFile(key), minVersion: 'TLSv1.2' })
      lan.listen(port, ip)
      await once(lan, 'listening')
      lanOrigin = 'https://' + ip + ':' + lan.address().port
    } catch (e) {
      http.close()
      lan?.close()
      registry.close()
      throw e
    }
  }
  async function open(id) {
    const dirLocal = id === 'main' ? dir : join(dir, 'spaces', id)
    const result = await createSpace(dirLocal, id !== 'main' || empty, id)
    instances.set(id, result)
    return result
  }
  async function createSpace(dir, empty, space) {
    let work, kb
    try {
      await mkdir(dir, { recursive: true })
      work = openWorkspace(dir, engines, { empty })
      kb = await connectKnowledge(
        dir,
        () =>
          work.data.notes.filter(
            (n) => n.state === 'active' && n.kind !== 'quote' && !knowledgeScope(work.data, n),
          ),
        knowledgeConfig,
      )
    } catch (e) {
      http.close()
      work?.close()
      throw e
    }
    let paused = false
    let child,
      online = false,
      assignment,
      closed = false
    function fail(r, msg) {
      if (!busy(r)) return
      const c = work.item(r.caseId)
      r.status = 'failed'
      r.finished = now()
      r.error = msg
      c.status = 'open'
      audit(c, '运行未完成 · ' + msg)
      notify(work.data, '运行失败 · ' + c.title, c.id, c.room ? 'chat' : 'issue')
      work.persist()
    }
    const pool = makePool(work, fail)
    const live = liveRoom(work),
      preview = previews(work)
    async function claim() {
      if (paused || !online || assignment || closed) return
      const r = work.data.runs.findLast((r) => r.status === 'queued' && !r.worker)
      if (!r) return
      const lease = randomUUID(),
        c = work.item(r.caseId)
      assignment = { lease, id: r.id, last: Date.now(), start: Date.now() }
      r.status = 'running'
      r.started = now()
      r.steps = [{ at: now(), phase: 'kb', label: '检索历史经验' }]
      work.persist()
      const q = [c.title, c.intent, ...c.sources.slice(0, 2).map((s) => s.body)].join(' ')
      const suggestions = await kb.search(q).catch(() => null)
      if (closed || assignment?.lease !== lease) return
      const current = work.data.runs.find((x) => x.id === r.id)
      if (!busy(current)) {
        assignment = null
        return claim()
      }
      if (!suggestions) current.kbError = true
      const allowed = work.data.notes.filter(
        (n) => mayUse(work.data, n, c) && n.state === 'active' && n.kind !== 'quote',
      )
      const manual = (current.selected || []).map((k) =>
        allowed.find((n) => n.id === k.id && n.revision === k.revision),
      )
      const expired = (current.roster || []).some((a) =>
        a.derived?.some((k) => !allowed.some((n) => n.id === k.id && n.revision === k.revision)),
      )
      if (expired || manual.some((n) => !n)) {
        fail(current, '所选知识已变更，请重新选择')
        assignment = null
        return claim()
      }
      const auto = (suggestions || [])
        .map((s) =>
          allowed.find(
            (n) =>
              n.id === s.note &&
              n.caseId !== c.id &&
              n.feedback.find((f) => f.caseId === c.id)?.value !== '例外',
          ),
        )
        .filter(Boolean)
      const notes = manual.length ? manual : current.engine === 'local' ? auto.slice(0, 3) : []
      current.related = notes.map((n) => ({ id: n.id, revision: n.revision }))
      work.persist()
      if (
        r.docs?.some(
          (k) => !work.data.docs.some((x) => x.id === k.id && !x.deleted && x.revision === k.revision),
        )
      ) {
        fail(current, '关联文档已变化，请重新运行')
        assignment = null
        return claim()
      }
      child.send({
        type: 'job',
        lease,
        job: {
          title: c.title,
          intent: c.intent,
          sources: c.sources.filter((x) => !x.superseded),
          mode: r.mode,
          members: r.members,
          engine: r.engine,
          pooling: r.pooling,
          template: r.template,
          instruction: r.instruction,
          limit: r.limit,
          bundle: c.bundle?.files.map(({ path, body }) => ({ path, body })),
          docs: r.docs
            ?.map((k) => work.data.docs.find((x) => x.id === k.id))
            .map(({ id, revision, title, body }) => ({ id, revision, title, body })),
          file: c.file ? { name: c.file.name, version: c.file.version, body: c.file.body } : undefined,
          decisions: c.decisions.slice(0, 12).map((x) => ({ title: x.title, answer: x.answer })),
          previous:
            c.room || c.step !== undefined
              ? c.cards
                  ?.map((x) => x.detail)
                  .join('\n')
                  .slice(0, 8000)
              : undefined,
          agents: r.roster || work.data.agents,
          knowledge: notes.map((n) => ({ id: n.id, revision: n.revision, title: n.title, body: n.body })),
        },
      })
    }
    function spawnWorker() {
      child = fork(join(home, 'app', 'daemon.mjs'), [], {
        execArgv: [],
        cwd: home,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      })
      child.on('message', (msg) => {
        if (closed) return
        if (msg.type === 'claim') {
          online = true
          return void claim()
        }
        if (!assignment || msg.lease !== assignment.lease) return
        assignment.last = Date.now()
        const r = work.data.runs.find((x) => x.id === assignment.id)
        if (msg.type === 'heartbeat') return
        if (msg.type === 'step') {
          if (!busy(r)) return
          if (msg.ids) r.ids = msg.ids
          r.steps.push({ phase: msg.phase, label: msg.label, at: now() })
          work.persist()
          return
        }
        if (msg.type === 'done') work.finish(r, msg.result)
        else fail(r, msg.error || '运行失败')
        assignment = null
      })
      child.on('exit', () => {
        if (closed) return
        online = false
        if (assignment)
          fail(
            work.data.runs.find((x) => x.id === assignment.id),
            '执行进程中断，请重试',
          )
        assignment = null
        setTimeout(() => {
          if (!closed) spawnWorker()
        }, 1000)
      })
    }
    spawnWorker()
    const watch = setInterval(() => {
      if (paused) return
      for (const c of work.data.cases.filter((c) => c.room && c.reminder && c.reminder <= now())) {
        delete c.reminder
        notify(work.data, '对话提醒 · ' + c.title, c.id, 'chat')
        work.data.inbox[0].for = c.creator || 'me'
        work.persist()
      }
      pool.check()
      for (const w of work.data.wakes.filter(
        (w) =>
          conditions(work.data, w) &&
          !busy(work.data.runs.find((r) => r.id === work.item(w.issue)?.current)),
      )) {
        try {
          work.update({ action: 'wakeNow', id: w.id })
        } catch (e) {
          work.data.wakes.find((x) => x.id === w.id).enabled = false
          work.persist()
        }
      }
      for (const t of work.data.cases.filter(
        (x) => x.room && x.queue?.length && !busy(work.data.runs.find((r) => r.id === x.current)),
      )) {
        try {
          work.update({ action: 'roomNext', id: t.id })
        } catch (e) {
          work.item(t.id).queue.shift()
          notify(work.data, '追加消息失败 · ' + e.message, t.id, 'chat')
          work.persist()
        }
      }
      for (const timer of work.data.timers.filter((t) => t.enabled && t.next && t.next <= now())) {
        try {
          work.update({ action: 'tick', id: timer.id, scheduled: true })
        } catch (e) {
          const t = work.data.timers.find((x) => x.id === timer.id)
          t.enabled = false
          notify(work.data, '自动化已暂停 · ' + e.message, t.id, 'auto')
          work.persist()
        }
      }
      if (!assignment) {
        if (online && work.data.runs.some(busy)) child.send({ type: 'wake' })
        return
      }
      if (Date.now() - assignment.last > 30000 || Date.now() - assignment.start > 900000) child.kill()
    }, 2500)

    async function handle(path, p, actor, json) {
      if (path === '/api/kb') {
        if (actor.role !== 'owner' || actor.api) return json({ error: '仅工作区所有者可访问共享库' }, 403)
        try {
          if (
            p.op === 'propose' &&
            work.data.notes.some((x) => x.id === p.note && knowledgeScope(work.data, x))
          )
            return json({ error: '私有内容不能直接发布到共享库' }, 403)
          if (['snapshot', 'compare'].includes(p.op)) {
            const connection = kb.info
            if (!connection) return json({ error: '请先连接共享库' }, 400)
            const { host, workspace } = connection
            const prior = p.note && work.data.notes.find((n) => n.id === p.note)
            if (
              p.note &&
              (!prior?.remote ||
                prior.remote.host !== host ||
                prior.remote.workspace !== workspace ||
                prior.revision !== p.revision)
            )
              return json({ error: '来源连接不一致或本机版本已变' }, 409)
            const page = await kb.manage({
              op: 'page',
              type: prior?.remote?.type || p.type,
              name: prior?.remote?.name || p.name,
            })
            if (kb.info?.host !== host || kb.info?.workspace !== workspace)
              return json({ error: '知识库连接已改变，请重试' }, 409)
            if (p.op === 'compare') return json(page)
            if (
              p.confirm !== true ||
              page.retired ||
              !Number.isSafeInteger(page.version) ||
              page.version !== p.version ||
              typeof page.body !== 'string' ||
              !page.body.trim() ||
              page.body.length > 16000
            )
              return json({ error: '请核对版本、页面是否退役及正文长度（最多 16000 字）' }, 409)
            const remote = { host, workspace, type: page.type, name: page.title, version: page.version }
            const match = work.data.notes.find(
              (n) =>
                n.remote &&
                ['host', 'workspace', 'type', 'name', 'version'].every(
                  (k) => remote[k] === n.remote[k],
                ) &&
                n.state !== 'revoked',
            )
            if (match) return json({ id: match.id, existing: true })
            const id = work.update(
              {
                action: 'kbImport',
                title: page.title,
                body: page.body,
                remote,
                draft: true,
                kind: 'method',
                origin: host + ' · ' + page.type + '/' + page.title + ' v' + page.version,
                collection: prior?.collection || '共享库',
              },
              actor,
            )
            return json({ id })
          }
          const result = await kb.manage(
            p,
            work.data.notes.find((x) => x.id === p.note),
          )
          if (['connect', 'disconnect', 'propose'].includes(p.op)) {
            if (p.op === 'propose') {
              const n = work.data.notes.find((x) => x.id === p.note)
              ;(n.exports ??= []).unshift({
                at: now(),
                name: p.name,
                type: p.type,
                revision: p.revision,
                result,
              })
            }
            work.persist()
          }
          return json(result)
        } catch (e) {
          return json(
            {
              error:
                e.status === 409
                  ? '共享页已更新，请重新读取基线版本'
                  : e.status === 404
                    ? '共享页不存在'
                    : p.op === 'propose'
                      ? '提交未确认。证据可能已保存，请先检查共享库，勿盲目重试'
                      : '请检查 KBClient 配置、连接及工具权限' +
                        (Number.isInteger(e.status) ? ' · ' + e.status : ''),
            },
            400,
          )
        }
      }
      if (path === '/api/search') {
        if (p.remote && (actor.role !== 'owner' || actor.api)) return json({ error: '无权限' }, 403)
        const q = String(p.q || '').trim()
        if (!q) return json([])
        return json(
          await kb.search(q, p.remote === true).catch(() => {
            throw Error('知识检索不可用，请检查连接和读取权限')
          }),
        )
      }
      if (path === '/api/live') return json(live(p, actor))
      if (path === '/api/worker') return json(pool.handle(actor, p))
      if (path === '/api/git' || path === '/api/github') {
        if (actor.role !== 'owner' || actor.api) return json({ error: '仅所有者可操作仓库' }, 403)
        return json(path === '/api/git' ? gitAction(work, p) : await githubAction(work, p))
      }
      if (path === '/api/channel') {
        const channel = work.data.channels.find(
          (x) => x.id === p.id && x.enabled && x.digest === hashKey(String(p.secret || '')),
        )
        if (!channel) return json({ error: '渠道不可用' }, 403)
        const id = work.update(
          { action: 'channelReceive', id: channel.id, secret: p.secret, payload: p.payload },
          { id: 'external-' + channel.id, name: channel.name, role: 'member' },
        )
        return json({ ok: true, id })
      }
      if (path === '/api/hook') {
        const a = work.data.timers.find(
          (t) => t.id === p.id && t.hookHash && t.hookHash === hashKey(String(p.secret || '')),
        )
        if (!a || !a.enabled) return json({ error: '触发器不可用' }, 403)
        if (!p.event || typeof p.event !== 'string' || p.event.length > 100)
          return json({ error: '需要唯一的事件 ID' }, 400)
        const id = work.update({ action: 'tick', id: a.id, hookId: p.event, extra: p.text })
        return json({ ok: true, id })
      }
      if (path !== '/api/action') return json({ error: '路径不存在' }, 404)
      authorize(work.data, actor, p)
      const id = work.update(p, actor)
      preview.check()
      if (assignment && !busy(work.data.runs.find((r) => r.id === assignment.id)))
        child.send({ type: 'stop', lease: assignment.lease })
      json({ ok: true, id })
      if (online && !assignment) child.send({ type: 'wake' })
    }
    return {
      work,
      kb,
      handle,
      preview,
      stopInvalid() {
        if (assignment && child.connected && !busy(work.data.runs.find((r) => r.id === assignment.id)))
          child.send({ type: 'stop', lease: assignment.lease })
      },
      get busy() {
        return !!assignment || work.data.runs.some(busy)
      },
      get online() {
        return online
      },
      get paused() {
        return paused
      },
      set paused(v) {
        paused = v
      },
      close() {
        closed = true
        clearInterval(watch)
        preview.close()
        if (child.connected) child.disconnect()
        kb.close()
        work.close()
      },
    }
  }
  for (const meta of registry.spaces) {
    const x = await open(meta.id)
    x.paused = !!meta.archived
  }
  async function respond(req, res) {
    const accepted = req.socket.encrypted ? lanOrigin : origin
    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'none'; frame-ancestors 'self'; object-src 'none'; style-src 'self' 'unsafe-inline'; form-action 'self'",
    )
    try {
      if (
        req.headers.host !== new URL(accepted).host ||
        (req.headers.origin && req.headers.origin !== accepted) ||
        req.headers['sec-fetch-site'] === 'cross-site'
      )
        return json({ error: '仅限本机访问' }, 403)
      const url = new URL(req.url, accepted)
      const path = url.pathname
      if (req.method === 'GET' && path === '/api/health')
        return json({
          app: 'starling',
          version: '0.4.0',
          online: instances.get('main').online,
          busy: [...instances.values()].some((x) => x.busy),
        })
      if (req.method === 'GET' && Object.hasOwn(assets, path)) {
        const [file, type] = assets[path]
        const buf = await readFile(join(home, 'web', file))
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' })
        res.end(buf)
        return
      }

      const space = String(req.headers['x-workspace'] || 'main')
      const instance = instances.get(space)
      let actor = registry.identity(req, space)
      if (req.method === 'GET' && path === '/api/state') {
        if (!actor) return json({ error: '请登录合聚变', login: true }, 401)
        if (!instance || instance.paused || !actor.role)
          return json(
            { error: '无权访问工作区', spaces: registry.context(actor, space, instances).spaces },
            403,
          )
        if (actor.scope === 'worker') return json({ error: '仅可访问执行队列' }, 403)
        const { work, online, kb } = instance
        const rev = [space, work.data.version, Number(online), registry.version, actor.id].join('-')
        if (url.searchParams.get('after') === rev) return json({ unchanged: true })
        const admin = actor.role === 'owner' && !actor.api
        return json({
          ...view(work.data, actor),
          lan: admin ? lanOrigin : undefined,
          rev,
          online,
          engines: admin ? engines : ['local'],
          shared: admin && kb.shared,
          kb: admin ? kb.info : null,
          followUp,
          github: admin && !!process.env.STARLING_GITHUB_TOKEN,
          account: registry.context(actor, space, instances),
        })
      }
      if (
        req.method !== 'POST' ||
        ![
          '/api/action',
          '/api/search',
          '/api/kb',
          '/api/account',
          '/api/git',
          '/api/worker',
          '/api/live',
          '/api/preview',
          '/api/hook',
          '/api/github',
          '/api/channel',
        ].includes(path)
      )
        return json({ error: '路径不存在' }, 404)
      if (
        !req.headers['content-type']?.startsWith('application/json') ||
        req.headers['x-starling'] !== '1'
      )
        return json({ error: '请求格式错误' }, 403)
      let body = ''
      req.setEncoding('utf8')
      for await (const part of req) {
        body += part
        if (body.length > 500000) return json({ error: '内容过长' }, 413)
      }
      const p = JSON.parse(body)
      if (!p || typeof p !== 'object' || Array.isArray(p)) return json({ error: '需要对象参数' }, 400)
      actor = registry.identity(req, space)

      if (path === '/api/account') {
        const reply = await registry.account(p, req, res, open, space, instances)
        if (p.op === 'role' || p.op === 'grant') instance?.stopInvalid()
        return json(reply)
      }
      if (!instance || instance.paused) return json({ error: '工作区不存在' }, 404)
      if (!actor?.role && !['/api/channel', '/api/hook'].includes(path))
        return json({ error: '请登录合聚变', login: true }, 401)
      if (actor?.scope === 'worker' && path !== '/api/worker') return json({ error: '无权限' }, 403)
      if (path === '/api/preview') {
        if (req.socket.encrypted || actor.role !== 'owner' || (actor.api && actor.scope !== 'tasks'))
          return json({ error: '仅本机所有者可管理预览' }, 403)
        return json(await instance.preview.handle(p))
      }
      await instance.handle(path, p, actor, json)
    } catch (e) {
      json({ error: e instanceof SyntaxError ? '无效请求' : e.message }, 400)
    }
  }
  http.on('request', respond)
  lan?.on('request', respond)
  return {
    origin,
    lanOrigin,
    close: async () => {
      lan?.close()
      lan?.closeAllConnections()
      for (const instance of instances.values()) instance.close()
      registry.close()
      http.close()
      http.closeAllConnections()
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const app = await start({
    port: Number(process.env.STARLING_PORT || 4387),
    dir: process.env.STARLING_HOME || undefined,
    empty: process.env.STARLING_EMPTY === '1',
    network: process.env.STARLING_LAN_IP
      ? {
          ip: process.env.STARLING_LAN_IP,
          cert: process.env.STARLING_TLS_CERT,
          key: process.env.STARLING_TLS_KEY,
          port: Number(process.env.STARLING_LAN_PORT || 4388),
        }
      : undefined,
  })
  console.log('合聚变 · starling  ' + app.origin)
  if (app.lanOrigin) console.log('团队 HTTPS · ' + app.lanOrigin)
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => app.close())
}
