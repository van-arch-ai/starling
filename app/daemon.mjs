import { analyze } from './goa.mjs'
import { execute } from './tasks.mjs'
import { askModel } from './provider.mjs'
import { setTimeout as delay } from 'node:timers/promises'
let active
const send = (msg) => {
  if (process.connected) process.send(msg)
}
process.on('disconnect', () => {
  active?.controller.abort()
  process.exit(0)
})
process.on('message', async (message) => {
  if (message.type === 'stop' && message.lease === active?.lease) {
    active.controller.abort()
    return
  }
  if (message.type === 'wake' && !active) {
    send({ type: 'claim' })
    return
  }
  if (message.type !== 'job' || active) return
  const { lease, job } = message
  const controller = new AbortController()
  active = { lease, controller }
  const heartbeat = setInterval(() => send({ type: 'heartbeat', lease }), 4000)
  const report = async (phase, label, ids) => {
    controller.signal.throwIfAborted()
    send({ type: 'step', lease, phase, label, ids })
    await delay(job.engine === 'local' ? 115 : 10, undefined, { signal: controller.signal })
  }
  try {
    const usage = []
    const result = await (job.template === 'work' || job.mode === 'leader' ? execute : analyze)(
      job,
      report,
      (text, agent) => askModel(job.engine, text, agent, controller.signal, usage, report),
    )
    controller.signal.throwIfAborted()
    result.usage = usage
    send({ type: 'done', lease, result })
  } catch (err) {
    controller.abort()
    send({ type: 'failed', lease, error: String(err.message || '执行失败').slice(0, 240) })
  } finally {
    clearInterval(heartbeat)
    active = undefined
    send({ type: 'claim' })
  }
})
send({ type: 'claim' })
