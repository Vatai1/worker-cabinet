import { after, before, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import jwt from 'jsonwebtoken'
import nodemailer from 'nodemailer'
import adminRouter from '../routes/admin.js'
import { query } from '../config/database.js'
import { notify } from '../config/notifications.js'
import { migrateNotificationDelivery } from '../db/migrate.js'
import { deliverEmails, isEmailDeliveryPaused, setEmailDeliveryPaused } from '../lib/notificationDelivery.js'

describe('Управление рассылкой и журнал писем', () => {
  const users = []
  const sent = []
  let server, base, orgId, oldSettings, oldEnabled
  let pauseAfterSend = false
  let rejectMail = false
  const previousEnv = Object.fromEntries(['MAIL_HOST', 'MAIL_RATE_PER_MINUTE'].map(key => [key, process.env[key]]))

  const call = async (method, path, user = users[0], body) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-organization-id': String(orgId), ...(user ? { Authorization: `Bearer ${user.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  const createEmail = (subject, channel = 'email') => notify({ userId: users[2].id, type: 'generic', channel, data: { subject, message: 'Текст письма' } })
  const row = async id => (await query('SELECT * FROM notification_queue WHERE id = $1', [id])).rows[0]

  before(async () => {
    oldSettings = (await query("SELECT settings, is_enabled FROM modules WHERE code = 'notifications'")).rows[0]
    oldEnabled = oldSettings.is_enabled
    oldSettings = oldSettings.settings || {}
    await migrateNotificationDelivery({ query })
    await migrateNotificationDelivery({ query })
    await query("UPDATE modules SET is_enabled = true WHERE code = 'notifications'")
    await setEmailDeliveryPaused(false)
    orgId = (await query("INSERT INTO organizations (name, slug) VALUES ('Тест журнала писем', $1) RETURNING id", [`email-admin-${Date.now()}`])).rows[0].id
    for (const role of ['superadmin', 'employee', 'employee']) {
      const user = (await query(
        `INSERT INTO users (email, password_hash, first_name, last_name, position, role, hire_date, status)
         VALUES ($1, '', 'Тест', 'Почтовый', 'Тест', $2, '2020-01-01', 'active') RETURNING id, email`,
        [`email-admin-${orgId}-${users.length}@example.test`, role]
      )).rows[0]
      users.push({ ...user, token: jwt.sign({ id: user.id }, process.env.JWT_SECRET, { expiresIn: '5m' }) })
      await query('INSERT INTO user_organizations (user_id, org_id, org_role, is_primary) VALUES ($1, $2, $3, true)', [user.id, orgId, users.length <= 2 ? 'admin' : 'employee'])
    }
    process.env.MAIL_HOST = 'smtp.example.test'
    process.env.MAIL_RATE_PER_MINUTE = '100000'
    mock.method(nodemailer, 'createTransport', () => ({ sendMail: async mail => {
      if (rejectMail) throw new Error('550 Адрес отклонён')
      sent.push(mail)
      if (pauseAfterSend) { pauseAfterSend = false; await setEmailDeliveryPaused(true) }
      return { messageId: `<email-admin-${sent.length}@example.test>` }
    } }))
    const app = express()
    app.use(express.json())
    app.use('/api/admin', adminRouter)
    app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message, code: err.code }))
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve) })
    base = `http://127.0.0.1:${server.address().port}/api/admin`
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    mock.restoreAll()
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    if (oldSettings) await query(
      `UPDATE modules SET settings = CASE WHEN $1 THEN jsonb_set(settings, '{emailDeliveryPaused}', $2::jsonb)
       ELSE settings - 'emailDeliveryPaused' END, is_enabled = $3 WHERE code = 'notifications'`,
      [Object.hasOwn(oldSettings, 'emailDeliveryPaused'), JSON.stringify(oldSettings.emailDeliveryPaused ?? false), oldEnabled]
    )
    await query('DELETE FROM audit_log WHERE user_id = ANY($1::int[])', [users.map(user => user.id)])
    await query('DELETE FROM users WHERE id = ANY($1::int[])', [users.map(user => user.id)])
    if (orgId) await query('DELETE FROM organizations WHERE id = $1', [orgId])
  })

  it('пускает к управлению и журналу только суперадминистратора, включая контекст учреждения', async () => {
    assert.equal((await call('GET', '/notifications/emails', null)).status, 401)
    assert.equal((await call('PATCH', '/notifications/email-delivery', null, { paused: true })).status, 401)
    for (const user of users.slice(1)) {
      assert.equal((await call('GET', '/notifications/emails', user)).status, 403)
      assert.equal((await call('PATCH', '/notifications/email-delivery', user, { paused: true })).status, 403)
    }
    assert.equal(await isEmailDeliveryPaused(), false)
  })

  it('проверяет тип paused и параметры фильтрации и пагинации', async () => {
    for (const body of [{}, { paused: 'false' }, { paused: 1 }, { paused: null }]) {
      assert.equal((await call('PATCH', '/notifications/email-delivery', users[0], body)).status, 400)
    }
    for (const suffix of ['?page=0', '?page=-1', '?limit=101', '?limit=0', '?status=unknown', '?page=1.5', '?page[]=1', `?search=${'a'.repeat(201)}`]) {
      assert.equal((await call('GET', `/notifications/emails${suffix}`)).status, 400)
    }
  })

  it('останавливает отправку, сохраняет очередь и состояние после повторного чтения; начало отправляет накопленное', async () => {
    const stopped = await call('PATCH', '/notifications/email-delivery', users[0], { paused: true })
    assert.equal(stopped.status, 200)
    assert.deepEqual(stopped.data, { email_paused: true })
    assert.equal((await call('GET', '/notifications/stats')).data.email_paused, true)
    const stale = (await query("SELECT settings FROM modules WHERE code = 'notifications'")).rows[0].settings
    const changed = await call('PATCH', '/modules/notifications/settings', users[0], { ...stale, emailDeliveryPaused: false })
    assert.equal(changed.status, 200)
    assert.equal(await isEmailDeliveryPaused(), true)
    const id = await createEmail('Накопленное письмо')
    const siteId = await createEmail('Уведомление в кабинете', 'site')
    const sentBefore = sent.length
    assert.equal(await deliverEmails(), 0)
    assert.equal(sent.length, sentBefore)
    assert.equal((await row(id)).status, 'pending')
    assert.equal((await row(id)).attempts, 0)
    assert.equal((await row(siteId)).status, 'sent')
    const started = await call('PATCH', '/notifications/email-delivery', users[0], { paused: false })
    assert.equal(started.status, 200)
    await deliverEmails()
    const delivered = await row(id)
    assert.equal(delivered.status, 'sent')
    assert.equal(delivered.attempts, 1)
    assert.equal(delivered.email_recipient, users[2].email)
    assert.equal(delivered.email_subject, 'Накопленное письмо')
    assert.ok(delivered.email_message_id)
    assert.ok(delivered.email_last_attempt_at)
    const audit = await query("SELECT action FROM audit_log WHERE user_id = $1 AND action IN ('email_delivery_pause', 'email_delivery_resume')", [users[0].id])
    assert.deepEqual(new Set(audit.rows.map(item => item.action)), new Set(['email_delivery_pause', 'email_delivery_resume']))
  })

  it('пауза в середине пакета возвращает оставшиеся письма в очередь без лишних попыток', async () => {
    const ids = await Promise.all([createEmail('Пакет 1'), createEmail('Пакет 2'), createEmail('Пакет 3')])
    pauseAfterSend = true
    const sentBefore = sent.length
    assert.equal(await deliverEmails(), 1)
    assert.equal(sent.length, sentBefore + 1)
    const rows = await Promise.all(ids.map(row))
    assert.equal(rows.filter(item => item.status === 'sent').length, 1)
    assert.equal(rows.filter(item => item.status === 'pending' && item.attempts === 0 && !item.locked_at).length, 2)
    await setEmailDeliveryPaused(false)
    await deliverEmails()
    assert.ok((await Promise.all(ids.map(row))).every(item => item.status === 'sent' && item.attempts === 1))
  })

  it('журнал сохраняет фактический адрес после смены почты, фильтрует тему и не включает уведомления сайта', async () => {
    const oldEmail = users[2].email
    await query('UPDATE users SET email = $1 WHERE id = $2', [`new-${oldEmail}`, users[2].id])
    const result = await call('GET', `/notifications/emails?status=sent&search=${encodeURIComponent(oldEmail)}&limit=1`)
    assert.equal(result.status, 200)
    assert.ok(result.data.total >= 4)
    assert.equal(result.data.emails.length, 1)
    assert.equal(result.data.emails[0].recipient, oldEmail)
    assert.ok(result.data.emails[0].email_message_id)
    assert.equal(result.data.emails[0].data, undefined)
    const search = await call('GET', `/notifications/emails?search=${encodeURIComponent('Накопленное письмо')}`)
    assert.equal(search.data.total, 1)
    assert.equal(search.data.emails[0].subject, 'Накопленное письмо')
    const second = await call('GET', '/notifications/emails?status=sent&limit=1&page=2')
    assert.notEqual(result.data.emails[0].id, second.data.emails[0].id)
    assert.equal((await call('GET', `/notifications/emails?search=${encodeURIComponent('Уведомление в кабинете')}`)).data.total, 0)
  })

  it('журнал показывает ошибку SMTP, время повторной попытки и окончательный отказ', async () => {
    const id = await createEmail('Письмо с ошибкой')
    rejectMail = true
    await deliverEmails()
    let result = await call('GET', `/notifications/emails?search=${encodeURIComponent('Письмо с ошибкой')}`)
    assert.equal(result.data.emails[0].status, 'pending')
    assert.match(result.data.emails[0].error, /550/)
    assert.ok(result.data.emails[0].next_attempt_at)
    assert.ok(result.data.emails[0].email_last_attempt_at)
    await query("UPDATE notification_queue SET attempts = 4, next_attempt_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [id])
    await deliverEmails()
    result = await call('GET', '/notifications/emails?status=failed')
    assert.ok(result.data.emails.some(item => item.id === id && item.attempts === 5 && item.error.includes('550') && !item.next_attempt_at))
    rejectMail = false
  })
})
