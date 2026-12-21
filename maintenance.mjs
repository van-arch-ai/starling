import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
const root = dirname(fileURLToPath(import.meta.url))
const home = resolve(process.env.STARLING_HOME || join(root, '.starling'))
const [cmd, source, destination] = process.argv.slice(2)
const ensure = (v, info) => {
  if (!v) throw new Error(info)
}
const sum = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const storage = (id) => {
  ensure(id === 'main' || /^[0-9a-f]{20}$/.test(id), '无效的工作区编号')
  return id === 'main' ? 'starling.sqlite' : 'spaces/' + id + '/starling.sqlite'
}
function snap(target) {
  const folder = resolve(target)
  const all = new Map()
  const load = (name) => {
    const db = new DatabaseSync(join(home, name), { readOnly: true })
    const version = db.prepare('PRAGMA data_version').get().data_version
    all.set(name, { db, version })
    return db
  }
  try {
    const access = load('access.sqlite')
    const registry = JSON.parse(
      access.prepare('SELECT body FROM registry WHERE id=1').get()?.body || '{"spaces":[{"id":"main"}]}',
    )
    for (const x of registry.spaces) load(storage(x.id))
    mkdirSync(folder)
    const files = {}
    for (const [key, { db }] of all) {
      const file = join(folder, key)
      mkdirSync(dirname(file), { recursive: true })
      db.prepare('VACUUM INTO ?').run(file)
      files[key] = sum(file)
    }
    for (const { db, version } of all.values())
      ensure(
        db.prepare('PRAGMA data_version').get().data_version === version,
        '备份期间工作区已变化。请停止服务后重试到新路径',
      )
    const manifest = {
      app: 'starling',
      format: 1,
      created: new Date().toISOString(),
      spaces: registry.spaces.map((x) => x.id),
      files,
    }
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' })
  } finally {
    for (const { db } of all.values()) db.close()
  }
  return verify(folder)
}
function verify(folder) {
  const meta = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))
  ensure(meta.app === 'starling' && meta.format === 1 && meta.spaces.includes('main'), '备份格式错误')
  for (const name of ['access.sqlite', ...meta.spaces.map(storage)]) {
    const file = join(folder, name)
    ensure(sum(file) === meta.files[name], '快照校验失败 ' + name)
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      ensure(db.prepare('pragma integrity_check').get().integrity_check === 'ok', '数据库完整性检查失败')
      if (name === 'access.sqlite') {
        const spaces = JSON.parse(
          db.prepare('SELECT body FROM registry WHERE id=1').get()?.body || '{"spaces":[{"id":"main"}]}',
        ).spaces
        ensure(
          JSON.stringify(spaces.map((x) => x.id)) === JSON.stringify(meta.spaces),
          '工作区目录不完整',
        )
      } else
        ensure(
          Array.isArray(JSON.parse(db.prepare('SELECT body FROM app WHERE id=1').get().body).cases),
          '任务数据无效',
        )
    } finally {
      db.close()
    }
  }
  return meta
}
function restore(folder, target) {
  const meta = verify(folder)
  mkdirSync(target)
  for (const name of ['access.sqlite', ...meta.spaces.map(storage)]) {
    const file = join(target, name)
    mkdirSync(dirname(file), { recursive: true })
    const source = new DatabaseSync(join(folder, name), { readOnly: true })
    try {
      source.prepare('VACUUM INTO ?').run(file)
    } finally {
      source.close()
    }
    const db = new DatabaseSync(file)
    try {
      const auth = name === 'access.sqlite',
        table = auth ? 'registry' : 'app'
      const body = db.prepare('SELECT body FROM ' + table + ' WHERE id=1').get()?.body
      if (!body) continue
      const d = JSON.parse(body)
      if (auth) {
        d.keys = []
        d.invites = []
        d.sessions = []
      } else {
        for (const a of d.timers) {
          a.enabled = false
          delete a.hookHash
        }
        for (const c of d.channels || []) {
          c.enabled = false
          delete c.digest
        }
        for (const w of d.wakes || []) w.enabled = false
        for (const c of d.cases)
          if (c.queue?.length) {
            c.recoveredQueue = c.queue
            c.queue = []
          }
        for (const r of d.runs)
          if (['queued', 'running'].includes(r.status)) {
            r.status = 'cancelled'
            r.finished = new Date().toISOString()
            r.error = '由备份恢复，请核对后重新运行'
          }
        d.workers = []
      }
      d.version++
      db.prepare('UPDATE ' + table + ' SET body=? WHERE id=1').run(JSON.stringify(d))
    } finally {
      db.close()
    }
  }
  return meta
}
try {
  ensure(
    source && ['snapshot', 'verify', 'restore'].includes(cmd) && (cmd !== 'restore' || destination),
    'node maintenance.mjs snapshot 新目录 | verify 快照目录 | restore 快照目录 新目录',
  )
  const result =
    cmd === 'snapshot' ? snap(source) : cmd === 'verify' ? verify(source) : restore(source, destination)
  console.log('starling · ' + cmd + ' · ' + result.spaces.length + ' 个工作区 · ' + result.created)
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
