import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import ExcelJS from 'exceljs'
import { query } from '../config/database.js'
import { toLocalDateStr } from '../lib/dateUtils.js'
import { runDailyTimesheetJob } from '../cron/timesheetCron.js'
import { BASE } from './helpers.js'

const stamp = Date.now()
const now = new Date()
const today = toLocalDateStr(now)
const yesterday = toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
const ids = { users: [], departments: [] }

const call = async (method, path, user, body) => {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: user ? { Authorization: `Bearer ${user.token}`, 'x-organization-id': user.orgId, 'Content-Type': 'application/json' } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, data: await response.json() }
}

const addDepartment = async (name, orgId) => {
  const { rows: [department] } = await query(
    'INSERT INTO departments (name, organization_id) VALUES ($1, $2) RETURNING id',
    [`${name} ${stamp}`, orgId]
  )
  ids.departments.push(department.id)
  return department.id
}

const addUser = async (name, role, departmentId, orgId) => {
  const { rows: [user] } = await query(
    `INSERT INTO users (email, password_hash, first_name, last_name, position, role, department_id, hire_date)
     VALUES ($1, '', 'Тест', $2, 'Тест', $3, $4, '2020-01-01') RETURNING id`,
    [`${ids.users.length}-${stamp}@timesheet.invalid`, name, role, departmentId]
  )
  ids.users.push(user.id)
  await query('INSERT INTO user_organizations (user_id, org_id, org_role, department_id) VALUES ($1,$2,$3,$4)', [user.id, orgId, role, departmentId])
  return { ...user, orgId, token: jwt.sign({ id: user.id }, process.env.JWT_SECRET) }
}

async function setVacation(userId, status, type = 'annual_paid') {
  const { rows } = await query(
    `INSERT INTO vacation_requests (user_id, start_date, end_date, duration, vacation_type_id, status_id, organization_id)
     SELECT $1, $2, $2, 1, vt.id, rs.id, 1
     FROM vacation_types vt CROSS JOIN request_statuses rs
     WHERE vt.code = $4 AND vt.organization_id = 1 AND rs.code = $3
     RETURNING id`,
    [userId, today, status, type]
  )
  assert.equal(rows.length, 1)
  return rows[0].id
}

describe('Дневной табель', () => {
  let manager, worker, otherWorker, hr, foreign, foreignManager, foreignDepartment, department, orgId, calendar, calendarTouched, sheet, vacation
  const entry = (user, code = 'Я', date = today) => ({ employee_id: user.id, date, code })

  before(async () => {
    department = await addDepartment('Отдел табеля', 1)
    manager = await addUser('Начальник', 'manager', department, 1)
    worker = await addUser('Отпускник', 'employee', department, 1)
    otherWorker = await addUser('Работник', 'employee', department, 1)
    hr = await addUser('Кадры', 'hr', null, 1)
    const { rows } = await query('INSERT INTO organizations (name, slug) VALUES ($1,$2) RETURNING id', [`Учреждение ${stamp}`, `timesheet-${stamp}`])
    orgId = rows[0].id
    foreignDepartment = await addDepartment('Чужой отдел', orgId)
    foreign = await addUser('ЧужойРаботник', 'employee', foreignDepartment, orgId)
    foreignManager = await addUser('ЧужойНачальник', 'manager', foreignDepartment, orgId)
    await query('UPDATE departments SET manager_id = $1 WHERE id = $2', [manager.id, department])
    await query('UPDATE departments SET manager_id = $1 WHERE id = $2', [foreignManager.id, foreignDepartment])
    calendar = (await query('SELECT * FROM calendar_holidays WHERE day = $1', [today])).rows[0]
    await query(
      `INSERT INTO calendar_holidays (day, year, kind, description)
       VALUES ($1,$2,'shortened','Тест табеля') ON CONFLICT (day) DO UPDATE SET kind = EXCLUDED.kind`,
      [today, now.getFullYear()]
    )
    calendarTouched = true
    const created = await call('POST', '/timesheet', manager, { year: now.getFullYear(), month: now.getMonth() + 1 })
    assert.equal(created.status, 201, JSON.stringify(created))
    sheet = created.data
  })

  after(async () => {
    await query('DELETE FROM notification_queue WHERE user_id = ANY($1)', [ids.users])
    await query('DELETE FROM vacation_requests WHERE user_id = ANY($1)', [ids.users])
    await query('DELETE FROM timesheets WHERE department_id = ANY($1)', [ids.departments])
    await query('UPDATE departments SET manager_id = NULL WHERE id = ANY($1)', [ids.departments])
    await query('DELETE FROM users WHERE id = ANY($1)', [ids.users])
    await query('DELETE FROM departments WHERE id = ANY($1)', [ids.departments])
    if (orgId) await query('DELETE FROM organizations WHERE id = $1', [orgId])
    if (calendar) await query('UPDATE calendar_holidays SET kind = $1 WHERE day = $2', [calendar.kind, today])
    else if (calendarTouched) await query('DELETE FROM calendar_holidays WHERE day = $1', [today])
  })

  it('ограничивает доступ и проверяет принадлежность работников и код отметки', async () => {
    const path = `/timesheet/${sheet.id}`
    assert.equal((await call('GET', '/timesheet')).status, 401)
    assert.equal((await call('GET', '/timesheet', worker)).status, 403)
    assert.equal((await call('GET', path, foreignManager)).status, 404)
    assert.equal((await call('PUT', path + '/entries', manager, [entry(foreign)])).status, 403)
    assert.equal((await call('PUT', path + '/entries', manager, [entry(worker, 'ЛЮБОЙ')])).status, 400)
    assert.equal((await call('PUT', path + '/entries', manager, [entry(worker, 'Я', '2020-01-01')])).status, 400)
    assert.equal((await call('PUT', path + '/entries', hr, [entry(worker)])).status, 403)
    assert.equal((await call('POST', '/timesheet', hr, {
      department_id: foreignDepartment, year: sheet.year, month: sheet.month,
    })).status, 403)
  })

  it('администратор ведёт и отправляет табель назначенного отдела', async () => {
    const managedDepartment = await addDepartment('Отдел администратора', 1)
    const admin = await addUser('Администратор отдела', 'admin', managedDepartment, 1)
    await query('UPDATE departments SET manager_id = $1 WHERE id = $2', [admin.id, managedDepartment])

    assert.equal((await call('GET', '/auth/me', admin)).data.managesDepartment, true)
    assert.deepEqual((await call('GET', '/timesheet/my-departments', admin)).data.map(d => d.id), [managedDepartment])
    assert.deepEqual((await call('GET', '/timesheet/my-departments', hr)).data, [])
    assert.equal((await call('PUT', `/timesheet/${sheet.id}/entries`, admin, [entry(manager)])).status, 403)
    assert.equal((await call('POST', `/timesheet/${sheet.id}/submit-today`, admin)).status, 403)

    const created = await call('POST', '/timesheet', admin, { department_id: managedDepartment, year: sheet.year, month: sheet.month })
    assert.equal(created.status, 201)
    const path = `/timesheet/${created.data.id}`
    const daily = path + `/days/${today}`
    assert.equal((await call('PUT', path + '/entries', admin, [entry(admin)])).status, 200)
    const submitted = await call('POST', daily + '/submit', admin)
    assert.equal(submitted.status, 200)
    const review = { status: 'approved', revision: submitted.data.revision }
    assert.equal((await call('PUT', daily + '/review', admin, review)).status, 403)
    assert.equal((await call('PUT', daily + '/review', hr, review)).status, 200)
  })

  it('различает ручную отметку Б и автоматическую отметку по беременности и родам', async () => {
    const dept = await addDepartment('Отдел отметок Б', 1)
    const head = await addUser('Начальник', 'manager', dept, 1)
    const employee = await addUser('Работница', 'employee', dept, 1)
    await query('UPDATE departments SET manager_id = $1 WHERE id = $2', [head.id, dept])
    const created = await call('POST', '/timesheet', head, { department_id: dept, year: sheet.year, month: sheet.month })
    assert.equal(created.status, 201)
    const path = `/timesheet/${created.data.id}`
    const leave = await setVacation(employee.id, 'approved', 'maternity')
    assert.equal((await call('POST', path + '/submit-today', head, { entries: [entry(head, 'Б')] })).status, 200)
    const locked = await call('GET', path, head)
    const mark = (detail, user) => detail.data.entries.find(e => e.employee_id === user.id && e.date === today)
    assert.equal(mark(locked, head).code, 'Б')
    assert.equal(mark(locked, head).is_automatic, false)
    assert.equal(mark(locked, employee).code, 'Б')
    assert.equal(mark(locked, employee).is_automatic, true)
    await query("UPDATE vacation_requests SET status_id = (SELECT id FROM request_statuses WHERE code = 'rejected') WHERE id = $1", [leave])
    const reviewed = await call('PUT', path + `/days/${today}/review`, hr, { status: 'returned', revision: 1, reason: 'Уточнение' })
    assert.equal(reviewed.status, 200)
    const returned = await call('GET', path, head)
    assert.equal(mark(returned, head).code, 'Б')
    assert.equal(mark(returned, employee), undefined)
    assert.equal((await call('POST', path + '/submit-today', head, { entries: [entry(employee, 'Г')] })).status, 200)
  })

  it('работа в выходной РП сохраняет время в табеле и отчёте', async () => {
    const dept = await addDepartment('Работа в выходной', 1)
    const head = await addUser('Начальник', 'manager', dept, 1)
    await query('UPDATE departments SET manager_id = $1 WHERE id = $2', [head.id, dept])
    const created = await call('POST', '/timesheet', head, { department_id: dept, year: sheet.year, month: sheet.month })
    assert.equal(created.status, 201)
    const path = `/timesheet/${created.data.id}`
    await query("UPDATE calendar_holidays SET kind = 'transfer' WHERE day = $1", [today])
    try {
      const edit = { ...entry(head, 'РП'), minutes: 185 }
      assert.equal((await call('PUT', path + '/entries', head, [edit])).status, 200)
      const detail = await call('GET', path, head)
      assert.ok(detail.data.entries.some(e => e.date === today && e.code === 'РП' && e.minutes === 185 && !e.is_automatic))
      const report = await call('GET', `/timesheet/report?date=${today}`, hr)
      assert.equal(report.data.find(e => e.id === head.id).code, 'РП')
      assert.equal((await call('POST', path + '/submit-today', head)).status, 200)
      const submitted = await call('GET', path, head)
      assert.ok(submitted.data.entries.some(e => e.date === today && e.code === 'РП' && e.minutes === 185 && e.is_submitted))
    } finally {
      await query("UPDATE calendar_holidays SET kind = 'shortened' WHERE day = $1", [today])
    }
  })

  it('показывает согласованный отпуск поверх явки и отклоняет неполную отправку без записи правок', async () => {
    const path = `/timesheet/${sheet.id}`
    vacation = await setVacation(worker.id, 'on_approval')
    const submitted = await call('POST', path + '/submit-today', manager)
    assert.equal(submitted.status, 400)
    assert.equal((await call('PUT', path + '/entries', manager, [entry(worker)])).status, 200)
    const draft = await call('GET', path, manager)
    assert.equal(draft.data.entries.find(e => e.employee_id === worker.id && e.date === today).code, 'Я')
    await query("UPDATE vacation_requests SET status_id = (SELECT id FROM request_statuses WHERE code = 'approved') WHERE id = $1", [vacation])
    const onLeave = await call('GET', path, manager)
    assert.equal(onLeave.data.entries.find(e => e.employee_id === worker.id && e.date === today).code, 'О')
    const report = await call('GET', `/timesheet/report?date=${today}`, hr)
    assert.equal(report.data.find(row => row.id === worker.id).code, 'О')
    assert.equal(report.data.find(row => row.id === otherWorker.id).code, null)
    const incomplete = await call('POST', path + `/days/${today}/submit`, manager, { entries: [entry(manager)] })
    assert.equal(incomplete.status, 400)
    const persisted = await query('SELECT 1 FROM timesheet_entries WHERE timesheet_id = $1 AND employee_id = $2 AND date = $3', [sheet.id, manager.id, today])
    assert.equal(persisted.rowCount, 0)
  })

  it('отправляет все отметки, блокирует правки, возвращает с уведомлением, принимает исправление', async () => {
    const path = `/timesheet/${sheet.id}`
    const daily = path + `/days/${today}`
    const submission = { entries: [entry(manager), entry(otherWorker)] }
    const replies = await Promise.all([
      call('POST', daily + '/submit', manager, submission),
      call('POST', daily + '/submit', manager, submission),
    ])
    assert.deepEqual(replies.map(res => res.status).sort(), [200, 409])
    const accepted = replies.find(res => res.status === 200)
    assert.equal(accepted.data.updated, 3)
    assert.equal((await call('PUT', path + '/entries', manager, [entry(manager, 'Б')])).status, 409)
    const pending = await call('GET', '/timesheet/days/submitted', hr)
    assert.ok(pending.data.some(d => d.timesheet_id === sheet.id && d.date === today))
    assert.equal((await call('PUT', daily + '/review', manager, { status: 'approved', revision: 1 })).status, 403)
    await query("UPDATE vacation_requests SET status_id = (SELECT id FROM request_statuses WHERE code = 'rejected') WHERE id = $1", [vacation])
    const locked = await call('GET', path, hr)
    assert.equal(locked.data.entries.find(e => e.employee_id === worker.id && e.date === today).code, 'О')
    assert.equal((await call('PUT', daily + '/review', hr, { status: 'returned', revision: 1 })).status, 400)
    const returned = await call('PUT', daily + '/review', hr, { status: 'returned', revision: 1, reason: 'Уточните явку' })
    assert.equal(returned.status, 200)
    assert.equal((await call('PUT', daily + '/review', hr, { status: 'returned', revision: 1, reason: 'Дубль' })).status, 409)
    const notifications = await query("SELECT data FROM notification_queue WHERE user_id = $1 AND type = 'timesheet_returned'", [manager.id])
    assert.equal(notifications.rowCount, 1)
    assert.equal(notifications.rows[0].data.departmentId, department)
    assert.equal(notifications.rows[0].data.date, today)
    assert.match(notifications.rows[0].data.message, /Уточните явку/)
    const corrected = await call('POST', daily + '/submit', manager, { entries: [entry(manager, 'Б'), entry(worker)] })
    assert.equal(corrected.status, 200, JSON.stringify(corrected))
    assert.equal(corrected.data.revision, 2)
    assert.equal((await call('PUT', daily + '/review', hr, { status: 'approved', revision: 1 })).status, 409)
    assert.equal((await call('PUT', daily + '/review', hr, { status: 'approved', revision: 2 })).status, 200)
    assert.equal((await call('PUT', path + '/entries', manager, [entry(manager)])).status, 409)
    const approved = await call('GET', path, hr)
    assert.equal(approved.data.days.find(d => d.date === today).status, 'approved')
    assert.equal(approved.data.entries.find(e => e.employee_id === manager.id && e.date === today).code, 'Б')
  })

  it('возвращает отметки активного учреждения и работников без табеля', async () => {
    const unassigned = await addUser('Без подразделения', 'employee', null, 1)
    const path = `/timesheet/report?date=${today}`
    assert.equal((await call('GET', path, manager)).status, 403)
    assert.equal((await call('GET', '/timesheet/report?date=2026-02-30', hr)).status, 400)
    const report = await call('GET', path, hr)
    assert.equal(report.status, 200)
    const codes = new Map(report.data.map(row => [row.id, row.code]))
    assert.equal(codes.get(worker.id), 'Я')
    assert.equal(codes.get(manager.id), 'Б')
    assert.equal(codes.get(unassigned.id), null)
    assert.equal(codes.has(foreign.id), false)
    assert.equal(codes.size, report.data.length)
  })

  it('позволяет переотправить возвращённый день, когда дата уже прошла', async () => {
    const [year, month] = yesterday.split('-').map(Number)
    let previous = sheet
    if (month !== sheet.month || year !== sheet.year) {
      const created = await call('POST', '/timesheet', manager, { year, month })
      assert.equal(created.status, 201)
      previous = created.data
    }
    await query(
      "INSERT INTO timesheet_days (timesheet_id, date, status, reason, employee_ids) VALUES ($1,$2,'returned','Проверка даты',$3)",
      [previous.id, yesterday, [manager.id, worker.id, otherWorker.id]]
    )
    const path = `/timesheet/${previous.id}/days/${yesterday}`
    const marks = [manager, worker, otherWorker].map(user => entry(user, 'Я', yesterday))
    const detail = await call('GET', `/timesheet/${previous.id}`, manager)
    const result = await call('POST', path + '/submit', manager, { entries: detail.data.nonWorkingDays.includes(yesterday) ? [] : marks })
    assert.equal(result.status, 200, JSON.stringify(result))
    assert.equal((await call('PUT', path + '/review', hr, { status: 'approved', revision: result.data.revision })).status, 200)
  })

  it('не раскрывает старые чужие отметки в табеле и Excel', async () => {
    await query(
      "INSERT INTO timesheet_entries (timesheet_id, employee_id, date, code, organization_id) VALUES ($1,$2,$3,'Я',1)",
      [sheet.id, foreign.id, today]
    )
    const detail = await call('GET', `/timesheet/${sheet.id}`, hr)
    assert.ok(!detail.data.entries.some(e => e.employee_id === foreign.id))
    const response = await fetch(`${BASE}/timesheet/${sheet.id}/export/excel`, {
      headers: { Authorization: `Bearer ${hr.token}`, 'x-organization-id': '1' },
    })
    assert.equal(response.status, 200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()))
    const worksheet = workbook.getWorksheet('Табель')
    assert.equal(worksheet.getCell('A1').value, 'Табель посещаемости')
    assert.match(worksheet.getCell('A2').value, /Отдел табеля/)
    assert.equal(worksheet.views[0].state, 'frozen')
    assert.equal(worksheet.views[0].xSplit, 1)
    assert.equal(worksheet.views[0].ySplit, 5)
    const names = worksheet.getColumn(1).values
    const managerRow = names.findIndex(name => String(name).includes('Начальник'))
    assert.equal(worksheet.getCell(managerRow, Number(today.slice(-2)) + 1).value, 'Б')
    assert.ok(names.some(name => String(name).includes('Начальник')))
    assert.ok(names.every(name => !String(name).includes('ЧужойРаботник')))
  })

  it('встраивает шрифт с Unicode в PDF табеля', async () => {
    const response = await fetch(`${BASE}/timesheet/${sheet.id}/export/pdf`, {
      headers: { Authorization: `Bearer ${hr.token}`, 'x-organization-id': '1' },
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/pdf')
    const pdf = Buffer.from(await response.arrayBuffer()).toString('latin1')
    assert.ok(pdf.startsWith('%PDF-'))
    assert.match(pdf, /\/FontName \/[A-Z]+\+LiberationSans/)
    assert.match(pdf, /\/ToUnicode \d+ 0 R/)
  })

  it('сохраняет старые отметки работника и заполняет остаток месяца подписью о переводе', async () => {
    const former = await addUser('Переведённый', 'employee', department, 1)
    const { rows: [archive] } = await query(
      "INSERT INTO timesheets (department_id, year, month, status, organization_id) VALUES ($1, 2077, 6, 'approved', 1) RETURNING id",
      [department]
    )
    await query(
      `INSERT INTO timesheet_entries (timesheet_id, employee_id, date, code, is_submitted, organization_id)
       VALUES ($1, $2, '2077-06-04', 'Я', true, 1), ($1, $2, '2077-06-07', 'В', true, 1)`,
      [archive.id, former.id]
    )
    await query(
      "INSERT INTO user_organizations (user_id, org_id, org_role, department_id) VALUES ($1, $2, 'employee', $3)",
      [former.id, orgId, foreignDepartment]
    )
    await query('UPDATE users SET department_id = $1 WHERE id = $2', [foreignDepartment, former.id])
    await query('UPDATE user_organizations SET is_active = false WHERE user_id = $1 AND org_id = 1', [former.id])
    const path = `/timesheet/${archive.id}`
    const fetchRow = async () => {
      const result = await call('GET', path, hr)
      assert.equal(result.status, 200)
      assert.ok(result.data.employees.some(e => e.id === former.id))
      assert.deepEqual(result.data.entries.filter(e => e.employee_id === former.id && e.code === 'Я').map(e => e.date), ['2077-06-04'])
      return result.data.transfers.find(span => span.employee_id === former.id)
    }
    const recorded = await query('SELECT id FROM department_transfers WHERE user_id = $1 AND from_department_id = $2', [former.id, department])
    assert.equal(recorded.rowCount, 1)
    await query('UPDATE department_transfers SET transferred_at = $1 WHERE id = $2', [new Date(2077, 5, 5, 12), recorded.rows[0].id])
    const span = await fetchRow()
    assert.equal(span.start_date, '2077-06-05')
    assert.equal(span.end_date, '2077-06-30')
    assert.match(span.label, /Переведён в «Учреждение .*», отдел «Чужой отдел .*»/)

    const xlsx = await fetch(`${BASE}${path}/export/excel`, {
      headers: { Authorization: `Bearer ${hr.token}`, 'x-organization-id': '1' },
    })
    assert.equal(xlsx.status, 200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Buffer.from(await xlsx.arrayBuffer()))
    const worksheet = workbook.getWorksheet('Табель')
    const row = worksheet.getColumn(1).values.findIndex(name => String(name).includes('Переведённый'))
    assert.equal(worksheet.getCell(row, 5).value, 'Я')
    assert.equal(worksheet.getCell(row, 6).value, span.label)
    assert.equal(worksheet.getCell(row, 31).master.address, worksheet.getCell(row, 6).address)

    await query('DELETE FROM department_transfers WHERE user_id = $1', [former.id])
    const inferred = await fetchRow()
    assert.equal(inferred.start_date, '2077-06-05')
    assert.match(inferred.label, /дата перевода неизвестна/)

    await query('UPDATE user_organizations SET is_active = true WHERE user_id = $1 AND org_id = 1', [former.id])
    await query('DELETE FROM user_organizations WHERE user_id = $1 AND org_id = 1', [former.id])
    await query('UPDATE department_transfers SET transferred_at = $1 WHERE user_id = $2', [new Date(2077, 5, 5, 12), former.id])
    assert.deepEqual(await fetchRow(), span)

    await query(
      "INSERT INTO user_organizations (user_id, org_id, org_role, department_id) VALUES ($1, 1, 'employee', $2)",
      [former.id, department]
    )
    await query(
      'UPDATE department_transfers SET transferred_at = $1 WHERE user_id = $2 AND to_department_id = $3',
      [new Date(2077, 5, 10, 12), former.id, department]
    )
    assert.deepEqual(await fetchRow(), { ...span, end_date: '2077-06-09' })
  })

  it('допускает нулевые часы при почасовом учёте', async () => {
    const dept = await addDepartment('Нулевые часы', 1)
    const head = await addUser('Начальник нулевых', 'manager', dept, 1)
    const hourly = await addUser('Почасовой нулевой', 'employee', dept, 1)
    await query('UPDATE departments SET manager_id = $1 WHERE id = $2', [head.id, dept])
    await query('INSERT INTO timesheet_employee_settings (user_id, organization_id, hourly) VALUES ($1, 1, true) ON CONFLICT (user_id, organization_id) DO UPDATE SET hourly = true', [hourly.id])
    const created = await call('POST', '/timesheet', head, { department_id: dept, year: sheet.year, month: sheet.month })
    assert.equal(created.status, 201)
    const path = `/timesheet/${created.data.id}`
    const submitted = await call('POST', path + '/submit-today', head, {
      entries: [{ employee_id: hourly.id, date: today, code: 'Я', minutes: 0 }, { employee_id: head.id, date: today, code: 'Я' }],
    })
    assert.equal(submitted.status, 200, JSON.stringify(submitted))
  })

  it('создание табеля конфликтует с месяцем любой существующей версии', async () => {
    const { rows: [legacy] } = await query(
      "INSERT INTO timesheets (department_id, organization_id, year, month, version, status) VALUES ($1, 1, 2099, 5, 3, 'approved') RETURNING id",
      [department]
    )
    const conflict = await call('POST', '/timesheet', manager, { department_id: department, year: 2099, month: 5 })
    assert.equal(conflict.status, 409)
    await query('DELETE FROM timesheets WHERE id = $1', [legacy.id])
    const fresh = await call('POST', '/timesheet', manager, { department_id: department, year: 2099, month: 6 })
    assert.equal(fresh.status, 201)
  })

  it('фоновое создание учитывает переключатель и сохраняет организацию отдела', async () => {
    const date = new Date(2088, 0, 1)
    const setting = (await query("SELECT value FROM system_settings WHERE key = 'timesheet_auto_create'")).rows[0]
    try {
      await query("UPDATE system_settings SET value = 'false' WHERE key = 'timesheet_auto_create'")
      await runDailyTimesheetJob(date)
      const disabled = await call('GET', '/timesheet?year=2088&month=1', foreignManager)
      assert.ok(disabled.data.every(t => t.department_id !== foreignDepartment))
      await query("UPDATE system_settings SET value = 'true' WHERE key = 'timesheet_auto_create'")
      await query("INSERT INTO module_overrides (org_id, module_code, is_enabled_override) VALUES ($1, 'timesheet', false) ON CONFLICT (org_id, module_code) DO UPDATE SET is_enabled_override = false", [orgId])
      await runDailyTimesheetJob(date)
      const moduleDisabled = await call('GET', '/timesheet?year=2088&month=1', foreignManager)
      assert.ok(moduleDisabled.data.every(t => t.department_id !== foreignDepartment))
      await query("DELETE FROM module_overrides WHERE org_id = $1 AND module_code = 'timesheet'", [orgId])
      await runDailyTimesheetJob(date)
      const own = await call('GET', '/timesheet?year=2088&month=1', foreignManager)
      assert.ok(own.data.some(t => t.department_id === foreignDepartment))
      const visible = await call('GET', '/timesheet?year=2088&month=1', hr)
      assert.ok(visible.data.every(t => t.department_id !== foreignDepartment))
    } finally {
      await query("UPDATE system_settings SET value = $1 WHERE key = 'timesheet_auto_create'", [setting.value])
      await query('DELETE FROM timesheets WHERE year = 2088 AND month = 1 AND created_by IS NULL AND created_at >= to_timestamp($1 / 1000.0)', [stamp])
    }
  })
})
