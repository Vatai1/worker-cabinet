import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import jwt from 'jsonwebtoken'
import { query } from '../config/database.js'
import adminRouter from '../routes/admin.js'
import notificationsRouter from '../routes/notifications.js'
import { notify, notifyBatch } from '../config/notifications.js'
import { getPushCopy } from '../config/notificationCopy.js'
import { listNotificationTemplates, mergeNotificationSample, resolveNotificationTemplate, validateNotificationTemplate } from '../config/notificationTemplates.js'
import { renderEmail } from '../lib/notificationEmail.js'

it('шаблон подставляет только значения, сохраняет переносы, переводит статус и не исполняет вложенные переменные', () => {
  const result = resolveNotificationTemplate('vacation_status_changed', { employeeName: '{{comment}}', status: 'rejected', comment: '<script>текст</script>' }, {
    vacation_status_changed: { title: '{{notificationTitle}}', body: '{{employeeName}}: {{statusLabel}}\n{{comment}} {{startDate}}' },
  })
  assert.deepEqual(result, { title: 'Статус отпуска', body: '{{comment}}: отклонена\n<script>текст</script> ' })
  const email = renderEmail({ type: 'vacation_status_changed', data: { notificationCopy: result } })
  assert.equal(email.subject, result.title)
  assert.ok(email.text.includes(result.body))
  assert.ok(email.html.includes('&lt;script&gt;текст&lt;/script&gt;'))
  assert.ok(!email.html.includes('<script>'))
  assert.ok(!email.html.includes('data-editable'))
  assert.deepEqual(getPushCopy('vacation_status_changed', { notificationCopy: result }), result)
})

it('проверяет неизвестные типы и переменные, пустые и слишком длинные поля, синтаксис и переносы в теме', () => {
  for (const [type, template] of [
    ['unknown', null], ['mailing', null],
    ['vacation_created', { title: '', body: 'Текст' }],
    ['vacation_created', { title: 'Заголовок', body: ' ' }],
    ['vacation_created', { title: 'а'.repeat(201), body: 'Текст' }],
    ['vacation_created', { title: 'Заголовок', body: 'а'.repeat(5001) }],
    ['vacation_created', { title: 'Заголовок', body: '{{message}}' }],
    ['vacation_created', { title: 'Заголовок', body: '{{employeeName}' }],
    ['vacation_created', { title: 'Тема\nBcc: адрес', body: 'Текст' }],
    ['vacation_created', { title: 'Заголовок', body: '{{constructor}}' }],
  ]) assert.throws(() => validateNotificationTemplate(type, template), { code: 'VALIDATION_ERROR' })
  assert.equal(validateNotificationTemplate('vacation_created', null), null)
  assert.deepEqual(validateNotificationTemplate('vacation_created', { title: '  Тема ', body: '{{ employeeName }}' }), { title: 'Тема', body: '{{ employeeName }}' })
  assert.equal(resolveNotificationTemplate('vacation_created', {}, {}), null)
  assert.equal(resolveNotificationTemplate('vacation_created', {}, { vacation_created: null }), null)
})

it('демо-данные превью объединяются с образцом, неизвестные ключи и не-строки отклоняются', () => {
  assert.throws(() => mergeNotificationSample('unknown', {}), { code: 'VALIDATION_ERROR' })
  assert.throws(() => mergeNotificationSample('vacation_created', 'текст'), { code: 'VALIDATION_ERROR' })
  assert.throws(() => mergeNotificationSample('vacation_created', ['массив']), { code: 'VALIDATION_ERROR' })
  assert.throws(() => mergeNotificationSample('vacation_created', { unknown: 'значение' }), { code: 'VALIDATION_ERROR' })
  assert.throws(() => mergeNotificationSample('vacation_created', { employeeName: 42 }), { code: 'VALIDATION_ERROR' })
  assert.equal(mergeNotificationSample('vacation_created', undefined).employeeName, 'Иванов Иван')
  const merged = mergeNotificationSample('vacation_created', { employeeName: 'Петров Пётр', startDate: '05.01.2027' })
  assert.equal(merged.employeeName, 'Петров Пётр')
  assert.equal(merged.startDate, '05.01.2027')
  assert.equal(merged.endDate, '14.12.2026')
})

it('список шаблонов отдаёт переменные с подписями', () => {
  const created = listNotificationTemplates().find(item => item.type === 'vacation_created')
  assert.deepEqual(created.variables, [
    { key: 'notificationTitle', label: 'Исходный заголовок' },
    { key: 'employeeName', label: 'ФИО сотрудника' },
    { key: 'startDate', label: 'Начало отпуска' },
    { key: 'endDate', label: 'Окончание отпуска' },
  ])
})

describe('Глобальное содержание уведомлений — API и PostgreSQL', () => {
  let server, base, orgId, oldTemplates, hadTemplates, wasEnabled
  const users = []
  const ids = []
  const template = { title: 'Отпуск: {{employeeName}}', body: 'Период {{startDate}} — {{endDate}}\nПроверьте заявку.' }

  async function call(method, path, user, body, withOrg = false) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
        ...(withOrg ? { 'x-organization-id': String(orgId) } : {}),
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }

  before(async () => {
    const module = (await query("SELECT settings, is_enabled FROM modules WHERE code = 'notifications'")).rows[0]
    hadTemplates = Object.hasOwn(module.settings || {}, 'contentTemplates')
    oldTemplates = module.settings?.contentTemplates
    wasEnabled = module.is_enabled
    await query("UPDATE modules SET is_enabled = true WHERE code = 'notifications'")
    orgId = (await query("INSERT INTO organizations (name, slug) VALUES ('Шаблоны тест', $1) RETURNING id", [`notification-templates-${Date.now()}`])).rows[0].id
    for (const role of ['superadmin', 'employee', 'employee']) {
      const user = (await query(
        `INSERT INTO users (email, password_hash, first_name, last_name, position, role, hire_date, status)
         VALUES ($1, '', 'Тест', 'Уведомлений', 'Тест', $2, '2020-01-01', 'active') RETURNING id`,
        [`notification-templates-${orgId}-${users.length}@example.test`, role]
      )).rows[0]
      users.push({ ...user, token: jwt.sign({ id: user.id }, process.env.JWT_SECRET, { expiresIn: '5m' }) })
      await query('INSERT INTO user_organizations (user_id, org_id, org_role, is_primary) VALUES ($1, $2, $3, true)', [user.id, orgId, users.length <= 2 ? 'admin' : 'employee'])
    }
    const app = express()
    app.use(express.json())
    app.use('/api/admin', adminRouter)
    app.use('/api/notifications', notificationsRouter)
    app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message, code: err.code }))
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve) })
    base = `http://127.0.0.1:${server.address().port}/api`
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    await query(`UPDATE modules SET settings = CASE WHEN $1 THEN jsonb_set(COALESCE(settings, '{}'), '{contentTemplates}', $2::jsonb)
      ELSE settings - 'contentTemplates' END, is_enabled = $3 WHERE code = 'notifications'`, [hadTemplates, JSON.stringify(oldTemplates ?? {}), wasEnabled])
    await query('DELETE FROM notification_queue WHERE id = ANY($1::int[])', [ids])
    await query('DELETE FROM audit_log WHERE user_id = ANY($1::int[])', [users.map(user => user.id)])
    await query('DELETE FROM users WHERE id = ANY($1::int[])', [users.map(user => user.id)])
    if (orgId) await query('DELETE FROM organizations WHERE id = $1', [orgId])
  })

  it('требует авторизацию и глобальную роль, включая админа учреждения', async () => {
    assert.equal((await call('GET', '/admin/notification-templates')).status, 401)
    for (const user of users.slice(1)) {
      assert.equal((await call('GET', '/admin/notification-templates', user, undefined, true)).status, 403)
      assert.equal((await call('PUT', '/admin/notification-templates/vacation_created', user, { template }, true)).status, 403)
    }
    const result = await call('GET', '/admin/notification-templates', users[0])
    assert.equal(result.status, 200)
    assert.equal(result.data.length, listNotificationTemplates().length)
  })

  it('сохраняет глобально даже с выбранным учреждением, проверяет входные данные и не меняет настройки соседних типов', async () => {
    const before = (await call('GET', '/admin/notification-templates', users[0])).data
    const result = await call('PUT', '/admin/notification-templates/vacation_created', users[0], { template }, true)
    assert.equal(result.status, 200)
    assert.deepEqual((await call('GET', '/admin/notification-templates', users[0])).data.find(item => item.type === 'vacation_created').template, template)
    assert.deepEqual(result.data.filter(item => item.type !== 'vacation_created'), before.filter(item => item.type !== 'vacation_created'))
    const invalid = await call('PUT', '/admin/notification-templates/vacation_created', users[0], { template: { title: 'Тема', body: '{{unknown}}' } })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.data.code, 'VALIDATION_ERROR')
    const stored = (await query("SELECT settings FROM modules WHERE code = 'notifications'")).rows[0].settings
    assert.deepEqual(stored.contentTemplates.vacation_created, template)
    const audit = await query("SELECT details FROM audit_log WHERE user_id = $1 AND action = 'notification_template_update'", [users[0].id])
    assert.ok(audit.rows.some(row => row.details.type === 'vacation_created'))
    const result2 = await call('PATCH', '/admin/modules/notifications/settings', users[1], { contentTemplates: { vacation_created: { title: 'Подмена', body: 'Подмена' } } }, true)
    assert.equal(result2.status, 200)
    assert.deepEqual((await query("SELECT settings FROM modules WHERE code = 'notifications'")).rows[0].settings, stored)
  })

  it('превью рендерит письмо с редактируемыми зонами, сырыми переменными и демо-данными без сохранения', async () => {
    const before = (await query("SELECT settings FROM modules WHERE code = 'notifications'")).rows[0].settings
    const preview = await call('POST', '/admin/notification-templates/preview', users[0], {
      type: 'vacation_created',
      title: 'Заявка {{employeeName}}',
      body: 'Период {{startDate}} — {{endDate}}',
      sample: { employeeName: 'Петров Пётр', startDate: '05.01.2027', endDate: '18.01.2027' },
    })
    assert.equal(preview.status, 200, JSON.stringify(preview))
    assert.equal(preview.data.subject, 'Заявка {{employeeName}}')
    assert.match(preview.data.html, /background-color:#0f4c81/)
    assert.match(preview.data.html, /data-editable="title"/)
    assert.match(preview.data.html, /data-editable="body"/)
    assert.match(preview.data.html, /Заявка \{\{employeeName\}\}/)
    assert.match(preview.data.html, /Период \{\{startDate\}\} — \{\{endDate\}\}/)
    assert.ok(preview.data.html.includes('Петров Пётр'))
    assert.match(preview.data.text, /Период \{\{startDate\}\} — \{\{endDate\}\}/)
    assert.equal(preview.data.sample.employeeName, 'Петров Пётр')
    assert.equal(preview.data.sample.startDate, '05.01.2027')
    assert.equal(preview.data.sample.departmentName, 'Отдел кадров')
    assert.equal((await call('POST', '/admin/notification-templates/preview', users[0], { type: 'vacation_created', title: 'Тема', body: 'Текст', sample: { unknown: 'x' } })).status, 400)
    const substitution = await call('POST', '/admin/notification-templates/preview', users[0], {
      type: 'vacation_substitution',
      title: 'Замещение {{employeeName}}',
      body: 'Период {{startDate}} — {{endDate}}',
      sample: { startDate: '02.11.2026', endDate: '06.11.2026' },
    })
    assert.equal(substitution.status, 200, JSON.stringify(substitution))
    assert.ok((substitution.data.html.match(/background-color:#dbe6f2/g) || []).length >= 2, 'праздник 04.11.2026 должен быть нерабочим в календаре письма')
    assert.match(substitution.data.html, /color:#c0392b[\s\S]{0,160}?cal-num[^>]*>4</, 'праздник 04.11.2026 должен быть выделен красным')
    const rich = await call('POST', '/admin/notification-templates/preview', users[0], {
      type: 'vacation_status_changed',
      title: 'Отпуск {{employeeName}}',
      body: 'Заявка {{statusLabel}}',
    })
    assert.equal(rich.status, 200, JSON.stringify(rich))
    assert.match(rich.data.html, /data-editable="title"/)
    assert.match(rich.data.html, /data-editable="body"/)
    assert.match(rich.data.html, /Отпуск \{\{employeeName\}\}/)
    assert.match(rich.data.html, /Заявка \{\{statusLabel\}\}/)
    assert.ok(rich.data.html.includes('Ваш отпуск по дням'), 'в письме одобренного отпуска должен быть календарь')
    assert.ok((rich.data.html.match(/cal-cell/g) || []).length >= 14, 'календарь должен покрывать период демо-данных')
    const richHoliday = await call('POST', '/admin/notification-templates/preview', users[0], {
      type: 'vacation_status_changed',
      title: 'Отпуск {{employeeName}}',
      body: 'Заявка {{statusLabel}}',
      sample: { startDate: '02.11.2026', endDate: '06.11.2026' },
    })
    assert.equal(richHoliday.status, 200, JSON.stringify(richHoliday))
    assert.match(richHoliday.data.html, /color:#c0392b[\s\S]{0,160}?cal-num[^>]*>4</, 'праздник 04.11.2026 должен быть красным в календаре')
    assert.equal((await call('POST', '/admin/notification-templates/preview', users[1], { type: 'vacation_created', title: 'Тема', body: 'Текст' })).status, 403)
    assert.equal((await call('POST', '/admin/notification-templates/preview', null, { type: 'vacation_created', title: 'Тема', body: 'Текст' })).status, 401)
    assert.equal((await call('POST', '/admin/notification-templates/preview', users[0], { type: 'unknown', title: 'Тема', body: 'Текст' })).status, 400)
    assert.equal((await call('POST', '/admin/notification-templates/preview', users[0], { type: 'vacation_created' })).status, 400)
    const after = (await query("SELECT settings FROM modules WHERE code = 'notifications'")).rows[0].settings
    assert.deepEqual(after, before)
  })

  it('применяет сохранённый текст к одиночной и массовой отправке, сохраняет ссылки и историю после сброса', async () => {
    const data = { employeeName: 'Иванов Иван', startDate: '01.12.2026', endDate: '14.12.2026', requestId: 42 }
    const id = await notify({ userId: users[2].id, type: 'vacation_created', data, channel: 'site' })
    ids.push(id)
    const batch = await notifyBatch({ userIds: [users[2].id, users[2].id], type: 'vacation_created', data, channel: 'site' })
    ids.push(...batch)
    assert.equal(batch.length, 1)
    const notice = (await query('SELECT * FROM notification_queue WHERE id = $1', [id])).rows[0]
    assert.deepEqual(notice.data.notificationCopy, { title: 'Отпуск: Иванов Иван', body: 'Период 01.12.2026 — 14.12.2026\nПроверьте заявку.' })
    assert.equal(notice.data.requestId, 42)
    const feed = await call('GET', '/notifications/my', users[2], undefined, true)
    assert.equal(feed.status, 200)
    assert.deepEqual(feed.data.notifications.find(item => item.id === id).data.notificationCopy, notice.data.notificationCopy)
    const email = renderEmail(notice)
    assert.equal(email.subject, 'Отпуск: Иванов Иван')
    assert.ok(email.text.startsWith(notice.data.notificationCopy.body))
    assert.deepEqual(getPushCopy(notice.type, notice.data), notice.data.notificationCopy)
    assert.equal((await call('PUT', '/admin/notification-templates/vacation_created', users[0], { template: null })).status, 200)
    const nextId = await notify({ userId: users[2].id, type: 'vacation_created', data, channel: 'site' })
    ids.push(nextId)
    assert.equal((await query('SELECT data FROM notification_queue WHERE id = $1', [nextId])).rows[0].data.notificationCopy, undefined)
    assert.deepEqual((await query('SELECT data FROM notification_queue WHERE id = $1', [id])).rows[0].data.notificationCopy, notice.data.notificationCopy)
  })
})
