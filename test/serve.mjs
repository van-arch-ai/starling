import { start } from '../server.mjs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
process.env.STARLING_SHARED_KB = '0'
const fixture = createServer(async (req, res) => {
  let body = ''
  req.setEncoding('utf8')
  for await (const b of req) body += b
  const text = JSON.parse(body).messages[0].content
  const input = JSON.parse(text.split('\n').at(-1))
  const output = {
    cards: [{ title: '文件修订', detail: '保留第一行，修改第二行。', type: 'fact', refs: ['M1'] }],
    fileBody: input.工作文件?.body.replace('draft', 'approved'),
  }
  res.end(
    JSON.stringify({
      usage: { prompt_tokens: 238, completion_tokens: 42 },
      choices: [{ message: { content: JSON.stringify(output) } }],
    }),
  )
})
fixture.listen(0, '127.0.0.1')
await once(fixture, 'listening')
process.env.STARLING_MODEL_URL = 'http://127.0.0.1:' + fixture.address().port + '/model'
process.env.STARLING_MODEL = 'local-ui-fixture'
process.env.STARLING_MODEL_KEY = 'local-fixture'
const dir = await mkdtemp(join(tmpdir(), 'starling-browser-tests-'))
const server = await start({ port: 0, dir })
console.log('ORIGIN=' + server.origin)
process.stdin.resume()
process.stdin.on('end', async () => {
  await server.close()
  fixture.close()
  fixture.closeAllConnections()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
})
