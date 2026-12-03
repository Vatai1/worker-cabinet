import { it } from 'node:test'
import assert from 'node:assert/strict'
import { renderEmail } from '../lib/notificationEmail.js'
import { notify } from '../config/notifications.js'
import { prepareVacationEmailData } from '../lib/vacationEmailDetails.js'

const request = {
  start_date: '2027-08-12', end_date: '2027-08-19', duration: 8,
  vacation_type_code: 'annual_paid', vacation_type_name: 'Ежегодный оплачиваемый',
}
const data = { requestId: 42, status: 'approved', startDate: '12.08.2027', endDate: '19.08.2027' }

function fixtureDatabase() {
  let inserted
  return {
    get inserted() { return inserted },
    async query(sql, params) {
      if (sql.includes('FROM modules')) return { rows: [{ is_enabled: true, settings: {} }] }
      if (sql.includes('FROM vacation_requests')) {
        assert.deepEqual(params, [42, 17])
        return { rows: [request] }
      }
      if (sql.includes('SELECT day, kind')) return { rows: [{ day: '2027-08-20', kind: 'holiday' }, { day: '2027-08-21', kind: 'shortened' }] }
      if (sql.includes('SELECT DISTINCT year')) return { rows: [{ year: 2027 }] }
      if (sql.includes('INSERT INTO notification_queue')) {
        inserted = JSON.parse(params[3])
        return { rows: [{ id: 1 }] }
      }
      throw new Error('Неожиданный запрос')
    },
  }
}

it('письмо получает факты из заявки и учитывает праздничный день и рабочую субботу', async () => {
  const db = fixtureDatabase()
  await notify({ userId: 17, type: 'vacation_status_changed', data, db })
  assert.deepEqual(db.inserted.vacationDetails, {
    startDate: '2027-08-12', endDate: '2027-08-19', days: 8, workingDays: 6,
    nonWorkingDays: ['2027-08-14', '2027-08-15'], holidays: [], returnDate: '2027-08-21',
    vacationTypeCode: 'annual_paid', vacationTypeName: 'Ежегодный оплачиваемый',
  })
  assert.equal(db.inserted.requestId, 42)
  assert.equal(data.vacationDetails, undefined)
})

it('использует оформление примера без блока «КСТАТИ» и подставляет реальные даты и ссылку', async t => {
  const previous = process.env.APP_URL
  t.after(() => { if (previous === undefined) delete process.env.APP_URL; else process.env.APP_URL = previous })
  process.env.APP_URL = 'https://cabinet.example.test'
  const prepared = await prepareVacationEmailData({ userId: 17, type: 'vacation_status_changed', data, db: fixtureDatabase() })
  const email = renderEmail({ type: 'vacation_status_changed', user_id: 17, data: prepared })
  assert.equal(email.subject, 'Заявка на отпуск согласована')
  assert.ok(email.html.includes('Хорошая новость'))
  assert.ok(email.html.includes('Ваш отпуск по дням'))
  assert.ok(email.html.includes('Что дальше'))
  assert.ok(email.html.includes('8 календарных дней'))
  assert.ok(email.html.includes('Рабочих дней в периоде: 6'))
  assert.ok(email.html.includes('21 августа<br>2027 года'))
  assert.ok(email.html.includes('суббота'))
  assert.ok(email.html.includes('https://cabinet.example.test/vacation?tab=history&amp;requestId=42'))
  assert.ok(!/кстати|плавный выход|lk\.company\.example|{{\w+}}/i.test(email.html))
  assert.ok(!email.html.includes('20 августа 2027'))
  assert.ok(email.text.includes('Выход на работу: 21 августа 2027'))
  assert.ok(email.text.includes('https://cabinet.example.test/vacation?tab=history&requestId=42'))
})

it('сохраняет содержание из глобальных настроек и экранирует пользовательский текст', () => {
  const email = renderEmail({ type: 'vacation_status_changed', data: {
    ...data, comment: '<img src=x onerror=alert(1)>',
    notificationCopy: { title: '<Своя тема>', body: 'Текст администратора\n<script>тест</script>' },
  } })
  assert.equal(email.subject, '<Своя тема>')
  assert.ok(email.html.includes('&lt;Своя тема&gt;'))
  assert.ok(email.html.includes('Текст администратора<br>&lt;script&gt;тест&lt;/script&gt;'))
  assert.ok(email.html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  assert.ok(!email.html.includes('<script>'))
  assert.ok(email.text.includes('Текст администратора\n<script>тест</script>'))
  assert.ok(!email.html.includes('href=""'))
})

it('не обещает отпускные для неоплачиваемого отпуска и не подставляет примерные сведения при отсутствии данных', () => {
  const email = renderEmail({ type: 'vacation_status_changed', data: { ...data, vacationDetails: { vacationTypeCode: 'unpaid' } } })
  assert.ok(!email.html.includes('Отпускные'))
  assert.ok(!email.html.includes('8 календарных'))
  assert.ok(!email.html.includes('20 августа'))
  assert.ok(!email.html.includes('Ваш отпуск по дням'))
  assert.ok(email.html.includes('См. заявку'))
})

it('отклонённые заявки сохраняют свой статус и не получают письмо об одобрении', async () => {
  const rejected = { ...data, status: 'rejected' }
  const prepared = await prepareVacationEmailData({ userId: 17, type: 'vacation_status_changed', data: rejected, db: { query() { throw new Error('Лишний запрос') } } })
  assert.equal(prepared, rejected)
  const email = renderEmail({ type: 'vacation_status_changed', data: prepared })
  assert.equal(email.subject, 'Заявка на отпуск отклонена')
  assert.ok(!email.html.includes('Хорошая новость'))
})
