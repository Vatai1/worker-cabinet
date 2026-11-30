import { it } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import nodemailer from 'nodemailer'
import { isMailConfigured } from '../lib/notificationEmail.js'

const ENV_KEYS = ['MAIL_HOST', 'MAIL_PORT', 'MAIL_SECURE', 'MAIL_IGNORE_TLS', 'MAIL_USER', 'MAIL_PASSWORD', 'MAIL_FROM']

function preserveEnv(t) {
  const previous = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]))
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
}

it('почта включена по MAIL_HOST без обязательного MAIL_USER', t => {
  preserveEnv(t)
  process.env.MAIL_USER = ''
  process.env.MAIL_HOST = ''
  assert.equal(isMailConfigured(), false)
  process.env.MAIL_HOST = 'relay.example.test'
  assert.equal(isMailConfigured(), true)
})

async function smtpFixture(t, { authenticated = false, ignoreTLS = 'true' } = {}) {
  preserveEnv(t)
  const commands = []
  const messages = []
  const sockets = new Set()
  let transport
  const createTransport = nodemailer.createTransport.bind(nodemailer)
  t.mock.method(nodemailer, 'createTransport', (...args) => {
    transport = createTransport(...args)
    return transport
  })
  const server = net.createServer(socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    let data = null
    socket.write('220 relay ESMTP\r\n')
    createInterface({ input: socket, crlfDelay: Infinity }).on('line', line => {
      if (data !== null) {
        if (line === '.') {
          messages.push(data.join('\n'))
          data = null
          socket.write('250 queued\r\n')
        } else data.push(line)
        return
      }
      const command = line.split(' ')[0].toUpperCase()
      commands.push(command)
      if (command === 'EHLO') socket.write(`250-relay\r\n250-STARTTLS\r\n250 ${authenticated ? 'AUTH PLAIN' : 'SIZE 1000000'}\r\n`)
      else if (command === 'STARTTLS') socket.write('454 TLS unavailable\r\n')
      else if (command === 'AUTH') socket.write(authenticated ? '235 authenticated\r\n' : '502 AUTH unavailable\r\n')
      else if (command === 'DATA') {
        data = []
        socket.write('354 send message\r\n')
      } else if (command === 'QUIT') socket.end('221 bye\r\n')
      else socket.write('250 ok\r\n')
    })
  })
  t.after(async () => {
    transport?.close()
    for (const socket of sockets) socket.destroy()
    await new Promise(resolve => server.close(resolve))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  Object.assign(process.env, {
    MAIL_HOST: '127.0.0.1', MAIL_PORT: String(server.address().port), MAIL_SECURE: 'false',
    MAIL_IGNORE_TLS: ignoreTLS, MAIL_USER: authenticated ? 'sender' : '',
    MAIL_PASSWORD: authenticated ? 'password' : '', MAIL_FROM: 'sender@example.test',
  })
  const { sendEmail } = await import(`../lib/notificationEmail.js?scenario=${encodeURIComponent(t.name)}`)
  return { commands, messages, send: () => sendEmail({ to: 'recipient@example.test', subject: 'Проверка SMTP', text: 'Проверка доставки' }) }
}

it('анонимный релей: отправляет письмо без AUTH и STARTTLS при MAIL_IGNORE_TLS=true', { timeout: 5000 }, async t => {
  const smtp = await smtpFixture(t)
  await smtp.send()
  assert.equal(smtp.commands.includes('AUTH'), false)
  assert.equal(smtp.commands.includes('STARTTLS'), false)
  assert.equal(smtp.messages.length, 1)
  assert.match(smtp.messages[0], /From: sender@example.test/)
  assert.match(smtp.messages[0], /To: recipient@example.test/)
})

it('SMTP с логином: сохраняет авторизацию', { timeout: 5000 }, async t => {
  const smtp = await smtpFixture(t, { authenticated: true })
  await smtp.send()
  assert.equal(smtp.commands.includes('AUTH'), true)
  assert.equal(smtp.messages.length, 1)
})

it('без MAIL_IGNORE_TLS=true продолжает запрашивать STARTTLS и не отправляет письмо при ошибке TLS', { timeout: 5000 }, async t => {
  const smtp = await smtpFixture(t, { ignoreTLS: '' })
  await assert.rejects(smtp.send(), { code: 'ETLS' })
  assert.equal(smtp.commands.includes('STARTTLS'), true)
  assert.equal(smtp.messages.length, 0)
})
