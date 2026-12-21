import { registerHooks } from 'node:module'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { KbClient } from '../../KBClient/lib/kb-client.js'
import '../../KBServer/tools/ts-resolve.mjs'

// Pin local source modules instead of using the original installation's junctions.
const root = new URL('../../KBServer/app/', import.meta.url)
const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@kbhub\/(knowledge-format|model-kit|service-kit)(?:\/(sections|node))?$/.exec(name)
    if (!match) return next(name, context)
    return {
      url: new URL(`packages/${match[1]}/src/${match[2] || 'index'}.ts`, root).href,
      shortCircuit: true,
      format: 'module-typescript',
    }
  },
})
const load = (path) => import(new URL('services/kb-service/src/' + path + '.ts', root))
const { createKbServer } = await load('http/server')
const { tokenDirectory } = await load('kb/scope-guard')
const { jsonFilePageStore, contentSha } = await load('store/page-store')
const { referenceFor } = await load('kb/kb-references')
hooks.deregister()

// A read-only projection. The source of truth for local revisions is SQLite.
// Revocation changes the next search immediately, without deleting KB files.
export async function connectKnowledge(dir, visible, config) {
  const workspace_id = 'starling-local'
  const token = randomUUID()
  const store = jsonFilePageStore({ root: join(dir, 'kb-index') })
  store.listSources = async (_ws, asOf) =>
    visible()
      .filter((n) => !asOf || n.created <= asOf)
      .map((n) => {
        const url = `starling://notes/${n.id}/versions/${n.revision}`
        return {
          workspace_id,
          id: referenceFor(url),
          url,
          canonical_url: url,
          kind: 'document_version',
          title: n.title,
          content: n.body,
          content_sha: contentSha(n.body),
          occurred_at: n.created,
          readable: true,
          fetched_at: n.created,
        }
      })
  const server = createKbServer({
    store,
    directory: tokenDirectory([{ token, role: 'reader', workspace_id, scopes: ['kb:read'] }]),
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const client = new KbClient({
    token,
    base_url: 'http://127.0.0.1:' + server.address().port,
    timeout_ms: 5000,
  })
  let shared, conf
  const permits = (tool) => !conf.allowed_tools || conf.allowed_tools.includes('kb_' + tool)
  const check = (tool) => {
    if (!shared || !permits(tool)) throw Error('知识服务未连接或工具未授权')
  }
  const scope = () => (conf?.workspace_id ? { workspace_id: conf.workspace_id } : {})
  async function connect() {
    const { loadConfig } = await import('../../KBClient/lib/config.js')
    const next =
      config ?? (await loadConfig({ cwd: fileURLToPath(new URL('../../KBClient/', import.meta.url)) }))
    if (!next.base_url || !next.token) throw Error('KBClient 缺少 KB_URL 或 KB_TOKEN')
    const url = new URL(next.base_url)
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
      throw Error('远程知识库需要 HTTPS')
    conf = next
    shared = new KbClient({ ...conf, timeout_ms: 10000 })
  }
  if (process.env.STARLING_SHARED_KB === '1') await connect().catch(() => {})
  async function query(reader, q) {
    const ws = reader === client ? {} : scope()
    if (reader !== client) {
      check('search')
      check('read')
    }
    const data = await reader.search({ ...ws, query: q.slice(0, 400), limit: 8 })
    const hits = [...(data.items || []), ...(data.summaries || [])].slice(0, 8)
    if (!hits.length) return []
    const back = await reader.read({
      ...ws,
      session_id: data.session_id,
      ids: hits.map((x) => x.cite_as),
    })
    return back.items.map((item) => ({
      key: item.source_id,
      title: item.title,
      body: item.body.slice(0, 4000),
      incomplete: item.truncated || item.body.length > 4000 || !back.complete,
      note: reader === client ? item.url.split('/')[3] : undefined,
    }))
  }
  return {
    get shared() {
      return !!shared
    },
    get info() {
      return !shared
        ? null
        : {
            host: new URL(conf.base_url).host,
            workspace: conf.workspace_id,
            write: conf.allow_write === true && permits('propose'),
          }
    },
    async manage(p, n) {
      if (p.op === 'disconnect') {
        shared = conf = undefined
        return { ok: true }
      }
      if (p.op === 'connect') {
        await connect()
        try {
          check('entries')
          await shared.entries(scope())
        } catch (e) {
          shared = conf = undefined
          throw e
        }
        return this.info
      }
      if (p.op === 'health') {
        const local = await client.health()
        if (shared) check('status')
        return {
          local: local.status || 'ok',
          remote: shared ? (await shared.health()).status || 'ok' : null,
        }
      }
      if (p.op === 'entries') {
        check('entries')
        const r = await shared.entries({
          ...scope(),
          query: String(p.q || '').slice(0, 120),
          include_retired: p.retired === true,
        })
        return (r.entries || []).map((x) => ({
          key: x.key,
          status: x.status,
          text: x.text,
          page: x.page || x.path,
        }))
      }
      if (['page', 'propose'].includes(p.op)) {
        const type = String(p.type || '').toLowerCase(),
          name = String(p.name || '').trim()
        if (
          !/^[a-z_]{1,30}$/.test(type) ||
          !name ||
          name.length > 100 ||
          /[/\\?#]/.test(name) ||
          /^\.+$/.test(name)
        )
          throw Error('页名或类型无效')
        if (p.op === 'page') {
          check('page_get')
          const r = await shared.pageGet({ ...scope(), type, name })
          return {
            title: name,
            type,
            body: r.markdown,
            version: r.version?.version_no,
            retired: r.retired,
            sources: r.sources?.length,
          }
        }
        check('propose')
        if (
          !this.info.write ||
          p.confirm !== true ||
          !n ||
          n.state !== 'active' ||
          n.kind === 'quote' ||
          n.revision !== p.revision ||
          !Number.isInteger(p.base) ||
          p.base < 0
        )
          throw Error('不符合提案条件')
        const writer = new KbClient(conf)
        const r = await writer.propose({
          ...scope(),
          task: 'batch',
          pages: [
            {
              type,
              name,
              base_version_no: p.base,
              notes: ['根据所附合聚变记录更新本页，保留来源与边界。'],
            },
          ],
          sources: [
            {
              kind: 'document_version',
              url: 'multica://documents/starling-' + n.id + '/versions/' + n.revision,
              title: n.title,
              content: n.body,
              occurred_at: n.created,
            },
          ],
        })
        return {
          pages: (r.pages || []).map((x) => ({ path: x.path, status: x.status, changed: x.changed })),
          issues: r.issues?.length || 0,
          recovered: !!r.recovered?.length,
          replayed: r.replayed === true,
        }
      }
      throw Error('未知知识库操作')
    },
    async search(q, remote = false) {
      if (remote && !shared) throw new Error('未启用共享知识库')
      return query(remote ? shared : client, q)
    },
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
