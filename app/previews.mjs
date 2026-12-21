import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'

// In-memory snapshots. This listener never maps a request to the host filesystem.
export function previews(work) {
  const live = new Map(),
    history = new Map()
  const log = (id, text) => {
    const entries = history.get(id) || []
    entries.unshift({ at: new Date().toISOString(), text })
    history.set(id, entries.slice(0, 20))
  }
  const stop = (id, reason = '手动停止') => {
    const handle = live.get(id)
    if (!handle) return
    clearTimeout(handle.timer)
    handle.server.close()
    handle.server.closeAllConnections()
    live.delete(id)
    log(id, reason)
  }
  function state(id) {
    const x = live.get(id)
    return { url: x?.url, expires: x?.expires, revision: x?.revision, logs: history.get(id) || [] }
  }
  async function handle(p) {
    const task = work.item(p.id)
    if (!task || task.room) throw Error('找不到任务')
    const id = task.id
    if (p.op === 'status') return state(id)
    if (p.op === 'stop') {
      stop(id)
      return state(id)
    }
    if (!['start', 'restart'].includes(p.op) || task.trashed || task.archived) throw Error('无法启动预览')
    const bundle = task.bundle?.files || []
    const files = task.file ? [{ path: task.file.name, body: task.file.body }, ...bundle] : bundle
    const allowed = new Map(files.map((f) => [f.path, f.body]))
    const entry =
      p.entry ||
      [...allowed.keys()].find((x) => /(^|\/)index\.html$/i.test(x)) ||
      allowed.keys().next().value
    if (!allowed.has(entry)) throw Error('请先添加可预览的工作文件')
    if (live.has(id)) {
      if (p.op !== 'restart') throw Error('预览正在运行')
      stop(id, '重新载入副本')
    }
    if (live.size >= 6) throw Error('请先关闭不用的预览')
    const prefix = '/' + randomUUID() + '/'
    const item = { revision: [task.file?.version || 0, task.bundle?.version || 0].join('/') }
    const server = createServer((req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader(
        'Content-Security-Policy',
        "sandbox; default-src 'none'; style-src 'self' 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      )
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'no-referrer')
      let name
      try {
        if (req.method === 'GET' && req.headers.host === item.host && req.url.startsWith(prefix))
          name = decodeURIComponent(req.url.slice(prefix.length).split('?')[0])
      } catch {}
      if (!allowed.has(name)) {
        res.writeHead(404)
        res.end()
        return
      }
      const type = /\.html$/i.test(name) ? 'text/html' : /\.css$/i.test(name) ? 'text/css' : 'text/plain'
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' })
      res.end(allowed.get(name))
      log(id, '读取 ' + name)
    })
    item.server = server
    live.set(id, item)
    try {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      if (live.get(id) !== item) throw Error('启动已取消')
      item.host = '127.0.0.1:' + server.address().port
      item.url = 'http://' + item.host + prefix + entry.split('/').map(encodeURIComponent).join('/')
      const ttl = 30 * 60000
      item.expires = new Date(Date.now() + ttl).toISOString()
      item.timer = setTimeout(() => stop(id, '预览到期'), ttl)
      log(id, '启动预览 · ' + entry)
      return state(id)
    } catch (e) {
      if (live.get(id) === item) stop(id, '启动失败')
      throw e
    }
  }
  return {
    handle,
    check() {
      for (const id of live.keys()) if (work.item(id)?.archived) stop(id, '任务已归档')
    },
    close() {
      for (const id of live.keys()) stop(id, '工作区关闭')
    },
  }
}
