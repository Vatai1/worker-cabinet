import http from 'node:http'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

const require = createRequire(import.meta.url)
const LIB = `${homedir()}/.config/opencode/scripts/lib/plan-canvas`
const HOST = '127.0.0.1'
const PORT = Number(process.env.ECC_PLAN_CANVAS_PORT) || 4517
const [command = 'status', target = '', ...rest] = process.argv.slice(2)
const flag = (name) => { const at = rest.indexOf(name); return at >= 0 ? rest[at + 1] : null }

const request = (method, path, body, timeoutMs = 0) => new Promise((done, fail) => {
  const req = http.request({ host: HOST, port: PORT, method, path, headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
    let data = ''
    res.setEncoding('utf8')
    res.on('data', (chunk) => { data += chunk })
    res.on('end', () => done({ status: res.statusCode, text: data }))
  })
  req.on('error', fail)
  if (timeoutMs) req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')))
  if (body) req.write(JSON.stringify(body))
  req.end()
})

const healthy = async () => {
  try { return (await request('GET', '/health', null, 1500)).status === 200 } catch { return false }
}

const ensureServer = async () => {
  if (await healthy()) return
  const boot = `
    const { createPlanCanvasServer } = require(${JSON.stringify(`${LIB}/server.js`)})
    const { createSessionStore } = require(${JSON.stringify(`${LIB}/sessions.js`)})
    const canvas = createPlanCanvasServer({ store: createSessionStore() })
    canvas.listen()
    const stop = () => canvas.close().then(() => process.exit(0))
    process.on('SIGTERM', stop)
    process.on('SIGINT', stop)
  `
  spawn(process.execPath, ['-e', boot], { detached: true, stdio: 'ignore' }).unref()
  for (let i = 0; i < 40; i++) {
    await new Promise((wait) => setTimeout(wait, 150))
    if (await healthy()) return
  }
  throw new Error('canvas server did not start')
}

const sessionFor = async (file) => {
  const list = JSON.parse((await request('GET', '/api/sessions')).text)
  return list.sessions.find((item) => item.file === file) || null
}

const run = async () => {
  await ensureServer()
  const file = target ? resolve(target) : ''

  if (command === 'open') {
    const res = await request('POST', '/api/sessions', { file, reopen: rest.includes('--reopen') })
    const json = JSON.parse(res.text)
    const url = res.status === 200 ? `http://${HOST}:${PORT}${json.url}` : undefined
    if (url) spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
    console.log(JSON.stringify({ ...json, url }))
    process.exit(res.status === 200 ? 0 : 2)
  }

  if (command === 'await') {
    const reply = flag('--reply')
    if (reply) {
      const session = await sessionFor(file)
      if (!session) { console.log(JSON.stringify({ status: 'missing' })); process.exit(2) }
      await request('POST', `/api/session/${session.key}/reply`, { text: reply })
    }
    const res = await request('GET', `/api/await?file=${encodeURIComponent(file)}`)
    console.log(res.text.trim())
    process.exit(0)
  }

  if (command === 'typing' || command === 'end' || command === 'status') {
    const session = await sessionFor(file)
    if (command === 'end') {
      const res = await request('POST', '/api/end', { file })
      console.log(res.text.trim())
    } else if (command === 'typing') {
      if (!session) { console.log(JSON.stringify({ status: 'missing' })); process.exit(2) }
      const res = await request('POST', `/api/session/${session.key}/typing`, { state: flag('--state') || 'thinking' })
      console.log(res.text.trim())
    } else {
      console.log(JSON.stringify({ server: 'up', session }, null, 1))
    }
    process.exit(0)
  }

  if (command === 'pending') {
    const list = JSON.parse((await request('GET', '/api/sessions')).text)
    console.log(JSON.stringify(list.sessions.filter((item) => Array.isArray(item.pendingFeedback) && item.pendingFeedback.length > 0), null, 1))
    process.exit(0)
  }

  console.log('usage: pc.mjs <open|await|typing|end|status> <file> [--reply text] [--state thinking|typing|idle] [--reopen] | pc.mjs pending')
  process.exit(1)
}

run().catch((err) => { console.error(err.message); process.exit(1) })
