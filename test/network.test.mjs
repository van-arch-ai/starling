import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { request } from 'node:https'
import { start } from '../server.mjs'
process.env.STARLING_SHARED_KB = '0'

test('TLS listener requires a configured owner and enforces identity, origin and secure cookies', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'starling-lan-'))
  let server
  t.after(async () => {
    await server?.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  })
  const cert = join(dir, 'cert.pem'),
    key = join(dir, 'key.pem'),
    ip = '127.0.0.1'
  const network = { cert, key, ip, port: 0 },
    opt = { dir, port: 0, empty: true }
  await assert.rejects(start({ ...opt, network }), /所有者/)
  const ssl = [
    'openssl',
    process.env.STARLING_TEST_OPENSSL,
    'D:/Program Files/Git/usr/bin/openssl.exe',
    'C:/Program Files/Git/usr/bin/openssl.exe',
  ].find((path) => {
    try {
      if (path) {
        execFileSync(path, ['version'], { stdio: 'ignore', windowsHide: true })
        return true
      }
    } catch {}
  })
  if (!ssl) return t.skip('set STARLING_TEST_OPENSSL to run TLS fixture')
  execFileSync(
    ssl,
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=' + ip,
      '-addext',
      'subjectAltName=IP:' + ip,
      '-days',
      '1',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore', windowsHide: true },
  )
  const ca = await readFile(cert)
  const account = { login: 'owner', password: 'only-for-local-tests' }
  const headers = { 'X-Starling': '1', 'Content-Type': 'application/json' }
  server = await start(opt)
  const setup = await fetch(server.origin + '/api/account', {
    method: 'POST',
    headers,
    body: JSON.stringify({ op: 'enable', ...account }),
  })
  assert.equal(setup.status, 200)
  await server.close()
  server = null
  server = await start({ ...opt, network })
  function send(path, body, cookie, origin = server.lanOrigin) {
    return new Promise((resolve, reject) => {
      const req = request(
        server.lanOrigin + '/api/' + path,
        {
          ca,
          servername: '',
          method: body ? 'POST' : 'GET',
          agent: false,
          headers: { ...headers, Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
        },
        (res) => {
          let text = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => (text += chunk))
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              data: JSON.parse(text),
              cookies: res.headers['set-cookie'],
            }),
          )
        },
      )
      req.on('error', reject)
      req.end(body ? JSON.stringify(body) : undefined)
    })
  }
  assert.equal((await send('state')).status, 401)
  const auth = await send('account', { ...account, op: 'login' })
  assert.equal(auth.status, 200)
  assert.match(auth.cookies[0], /HttpOnly;.*Secure/)
  const session = auth.cookies[0].split(';')[0]
  assert.equal((await send('state', null, session, 'http://localhost')).status, 403)
  const writes = await Promise.all(
    Array.from({ length: 8 }, (_, i) => send('action', { action: 'issue', title: '并行 ' + i }, session)),
  )
  assert.ok(writes.every((r) => r.status === 200))
  assert.equal(new Set(writes.map((r) => r.data.id)).size, 8)
  assert.equal((await send('state', null, session)).data.cases.length, 8)
  await send('account', { op: 'logout' }, session)
  assert.equal((await send('state', null, session)).status, 401)
})

test('chat model retries only temporary refusals, respects cancellation and records actual usage', async (t) => {
  const { askModel } = await import('../app/provider.mjs')
  const { createServer } = await import('node:http')
  let queue = [429, 503, 200],
    requests = 0
  const mock = createServer((req, res) => {
    req.resume()
    requests++
    const status = queue.shift() || 403
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '{"ok":true}' } }],
        usage: { prompt_tokens: 4, completion_tokens: 2 },
      }),
    )
  })
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    mock.close()
    mock.closeAllConnections()
  })
  process.env.STARLING_MODEL_URL = 'http://127.0.0.1:' + mock.address().port
  process.env.STARLING_MODEL = 'test'
  process.env.STARLING_MODEL_KEY = 'local-test'
  const controller = new AbortController()
  const trace = [],
    usage = []
  const run = (fn) => askModel('chat', 'test', { id: 'sample' }, controller.signal, usage, fn)
  assert.equal((await run((phase, label) => trace.push([phase, label]))).ok, true)
  assert.equal(trace.length, 2)
  assert.equal(requests, 3)
  assert.equal(usage.length, 1)
  await assert.rejects(run(), /403/)
  assert.equal(requests, 4)
  queue = [503, 200]
  await assert.rejects(
    run(() => controller.abort()),
    { name: 'AbortError' },
  )
  assert.equal(requests, 5)
})
