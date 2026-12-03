import { before, after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { renderEmail } from '../lib/notificationEmail.js'
import { clearWorkingCalendarCache, preloadWorkingCalendar } from '../lib/workingCalendar.js'

const previousFrontend = process.env.FRONTEND_URL

const render = (type, data, user_id = 1) => renderEmail({ type, data, user_id })

describe('Дизайн писем уведомлений', () => {
  before(() => { process.env.FRONTEND_URL = 'https://cabinet.example.test' })
  after(() => {
    if (previousFrontend === undefined) delete process.env.FRONTEND_URL
    else process.env.FRONTEND_URL = previousFrontend
  })

  it('календарь замещения помечает праздничные дни нерабочими и красным шрифтом', async () => {
    const data = () => ({ requestId: 9, employeeName: 'Иванов Иван Иванович', startDate: '16.11.2026', endDate: '20.11.2026' })
    try {
      clearWorkingCalendarCache()
      const withoutHolidays = render('vacation_substitution', data())
      assert.equal((withoutHolidays.html.match(/background-color:#dbe6f2/g) || []).length, 1)
      assert.ok(!/color:#c0392b[\s\S]{0,160}?cal-num/.test(withoutHolidays.html))
      await preloadWorkingCalendar({
        query: async () => ({ rows: [{ day: '2026-11-18', year: 2026, kind: 'holiday' }] }),
      })
      const withHolidays = render('vacation_substitution', data())
      assert.equal((withHolidays.html.match(/background-color:#dbe6f2/g) || []).length, 2)
      assert.match(withHolidays.html, /background-color:#dbe6f2[\s\S]{0,300}?cal-num[^>]*>18</)
      assert.match(withHolidays.html, /color:#c0392b[\s\S]{0,160}?cal-num[^>]*>18</)
      assert.match(withHolidays.html, /color:#c0392b[\s\S]{0,120}?>СР</)
      assert.match(withHolidays.html, /красные числа — праздники/)
    } finally {
      clearWorkingCalendarCache()
    }
  })

  it('заявка на отпуск: факты, календарь и кнопка руководителя', () => {
    const data = { requestId: 42, employeeId: 5, employeeName: 'Иванов Иван Иванович', startDate: '07.12.2026', endDate: '20.12.2026', days: 14 }
    const email = render('vacation_created', data)
    assert.equal(email.subject, 'Новая заявка на отпуск')
    assert.match(email.html, /background-color:#0f4c81/)
    assert.match(email.html, /Уведомление · Отпуск/)
    assert.match(email.html, /letter-spacing:1px[^>]*>Новая заявка</)
    assert.match(email.html, /Новая заявка на отпуск/)
    for (const label of ['Сотрудник', 'Период', 'Длительность']) assert.match(email.html, new RegExp(`fact-label[^>]*>${label}<`))
    assert.match(email.html, /Иванов Иван Иванович/)
    assert.match(email.html, /7 – 20 декабря<br>2026 года/)
    assert.match(email.html, /14 календарных дней/)
    assert.match(email.html, /Рассмотреть заявку/)
    assert.match(email.html, /https:\/\/cabinet\.example\.test\/vacation\?tab=approvals&amp;requestId=42/)
    assert.match(email.text, /Иванов Иван Иванович/)
    assert.match(email.text, /7 – 20 декабря\n2026 года/)
    assert.match(email.text, /14 календарных дней/)
    assert.match(email.text, /https:\/\/cabinet.example.test\/vacation\?tab=approvals&requestId=42/)
  })

  it('отклонённый отпуск: красный тон, комментарий и призыв выбрать другие даты', () => {
    const data = { requestId: 42, status: 'rejected', employeeName: 'Иванов Иван', startDate: '07.12.2026', endDate: '20.12.2026', days: 14, comment: 'Согласуйте другие даты' }
    const email = render('vacation_status_changed', data)
    assert.equal(email.subject, 'Заявка на отпуск отклонена')
    assert.match(email.html, /background-color:#c0392b/)
    assert.match(email.html, /Заявка не согласована/)
    assert.match(email.html, /Заявка на отпуск <span style="color:#c0392b">отклонена<\/span>/)
    assert.match(email.html, /<b>Комментарий:<\/b> Согласуйте другие даты/)
    assert.match(email.html, /Выбрать другие даты/)
    assert.match(email.html, /Что дальше/)
    assert.match(email.text, /Комментарий: Согласуйте другие даты/)
    assert.match(email.text, /дни остаются на балансе/)
  })

  it('замещение: зелёный тон и календарь периода', () => {
    const data = { requestId: 42, employeeName: 'Иванов Иван', startDate: '07.12.2026', endDate: '13.12.2026' }
    const email = render('vacation_substitution', data)
    assert.equal(email.subject, 'Замещение на отпуске')
    assert.match(email.html, /background-color:#2e9e4f/)
    assert.match(email.html, /Вы назначены замещающим/)
    assert.match(email.html, /На время отпуска Иванов Иван вы назначены замещающим сотрудником/)
    assert.match(email.html, /Ваш отпуск по дням/)
    assert.match(email.html, /cal-cell/)
    assert.match(email.html, /Права доступа/)
  })

  it('отмена замещения', () => {
    const email = render('vacation_substitution_removed', { requestId: 42, employeeName: 'Иванов Иван', startDate: '07.12.2026', endDate: '20.12.2026' })
    assert.equal(email.subject, 'Замещение отменено')
    assert.match(email.html, /Замещение отменено/)
    assert.match(email.html, /Вы больше не замещаете на этом отпуске/)
  })

  it('новый баг-репорт: янтарный тон и факты по сообщению', () => {
    const data = { reportId: 101, title: 'Не открывается карточка документа', author: 'Петров Пётр Петрович' }
    const email = render('bug_report_new', data)
    assert.equal(email.subject, 'Не открывается карточка документа')
    assert.match(email.html, /background-color:#b7791f/)
    assert.match(email.html, /Новое сообщение об ошибке/)
    assert.match(email.html, /Петров Пётр Петрович сообщил\(а\) об ошибке: «Не открывается карточка документа»/)
    for (const label of ['Автор', 'Тема', 'Статус']) assert.match(email.html, new RegExp(`fact-label[^>]*>${label}<`))
    assert.match(email.html, /сообщение №101/)
    assert.match(email.html, /https:\/\/cabinet\.example\.test\/admin\/global/)
  })

  it('статус баг-репорта: решён — зелёный тон', () => {
    const data = { reportId: 101, title: 'Не открывается карточка документа', status: 'resolved' }
    const email = render('bug_report_update', data)
    assert.match(email.html, /background-color:#2e9e4f/)
    assert.match(email.html, /Ошибка решена/)
    assert.match(email.html, /— <b style="color:#2e9e4f">решена<\/b>/)
    assert.match(email.html, /Статус/)
  })

  it('ответ на баг-репорт: текст ответа в блоке комментария', () => {
    const data = { reportId: 101, title: 'Не открывается карточка документа', message: 'Ошибка исправлена.\nПроверьте, пожалуйста.' }
    const email = render('bug_report_reply', data)
    assert.equal(email.subject, 'Ответ на сообщение об ошибке: Не открывается карточка документа')
    assert.match(email.html, /Ответ по вашему сообщению/)
    assert.match(email.html, /<b>Комментарий:<\/b> Ошибка исправлена.<br>Проверьте, пожалуйста\./)
    assert.match(email.text, /Ошибка исправлена.\nПроверьте, пожалуйста\./)
  })

  it('документ: кнопка открывает карточку', () => {
    const data = { documentId: 15, title: 'Положение о внутреннем трудовом распорядке' }
    const email = render('document_assigned', data)
    assert.match(email.html, /Документ для ознакомления/)
    assert.match(email.html, /карточка №15/)
    assert.match(email.html, /Открыть документ/)
    assert.match(email.html, /https:\/\/cabinet\.example\.test\/documents\?documentId=15/)
    assert.match(email.html, /Ознакомьтесь\./)
  })

  it('опрос: дедлайн с днём недели', () => {
    const data = { surveyId: 8, title: 'Обратная связь о работе личного кабинета', deadline: '2026-12-15' }
    const email = render('survey_assigned', data)
    assert.equal(email.subject, 'Новый опрос')
    assert.match(email.html, /Для вас доступен опрос/)
    assert.match(email.html, /15 декабря 2026 года/)
    assert.match(email.html, /вторник/)
    assert.match(email.html, /Пройти опрос/)
  })

  it('задача адаптации', () => {
    const email = render('onboarding_task', { taskId: 24, title: 'Ознакомьтесь с правилами информационной безопасности' })
    assert.match(email.html, /Задача адаптации/)
    assert.match(email.html, /задача №24/)
    assert.match(email.html, /План адаптации/)
  })

  it('напоминание о табеле: текст и ссылка на учреждение', () => {
    const data = { subject: 'Отправьте табель посещаемости', message: 'Табель отдела «Кадры» за 18 ноября 2026 года ещё не отправлен HR.', departmentId: 7, organizationId: 3, date: '2026-11-18' }
    const email = render('timesheet_reminder', data)
    assert.equal(email.subject, 'Отправьте табель посещаемости')
    assert.match(email.html, /background-color:#b7791f/)
    assert.match(email.html, /Табель ещё не отправлен/)
    assert.match(email.html, /Табель отдела «Кадры» за 18 ноября 2026 года ещё не отправлен HR\./)
    assert.match(email.html, /18 ноября 2026 года/)
    assert.match(email.html, /Открыть табель/)
    assert.match(email.text, /Табель отдела «Кадры» за 18 ноября 2026 года ещё не отправлен HR\./)
    assert.match(email.text, /organizationId=3/)
  })

  it('возврат табеля: красный тон и причина возврата', () => {
    const data = { subject: 'Табель возвращён на доработку', message: 'Отдел «Кадры», 18 ноября 2026 года. Уточните часы работы Иванова.', departmentId: 7, organizationId: 3, date: '2026-11-18' }
    const email = render('timesheet_returned', data)
    assert.match(email.html, /background-color:#c0392b/)
    assert.match(email.html, /Табель возвращён на исправление/)
    assert.match(email.html, /<b>Комментарий:<\/b> Отдел «Кадры», 18 ноября 2026 года\. Уточните часы работы Иванова\./)
    assert.match(email.html, /Исправить табель/)
    assert.match(email.text, /Отдел «Кадры», 18 ноября 2026 года. Уточните часы работы Иванова\./)
  })

  it('универсальное уведомление: без факт-панели, с кнопкой', () => {
    const email = render('generic', { subject: 'Обновление личного кабинета', message: 'Появились новые возможности.\nПодробности — в разделе уведомлений.' })
    assert.equal(email.subject, 'Обновление личного кабинета')
    assert.match(email.html, /Обновление личного кабинета/)
    assert.doesNotMatch(email.html, /class="fact-label"/)
    assert.doesNotMatch(email.html, /Что дальше/)
    assert.match(email.html, /https:\/\/cabinet\.example\.test\/notifications/)
    assert.match(email.text, /Подробности — в разделе уведомлений\./)
  })

  it('рассылка: без кнопки, текст письма и изображения', () => {
    const data = { title: 'Новости организации', message: 'Коллеги, добрый день!\n15 декабря в 15:00 — общая встреча.', imageUrls: ['https://cabinet.example.test/img/1.png'] }
    const email = render('mailing', data)
    assert.equal(email.subject, 'Новости организации')
    assert.match(email.html, /Рассылка/)
    assert.match(email.html, /Коллеги, добрый день!<br>15 декабря в 15:00 — общая встреча\./)
    assert.match(email.html, /<img src="https:\/\/cabinet\.example\.test\/img\/1\.png"/)
    assert.doesNotMatch(email.html, /padding:14px 34px/)
    assert.match(email.html, /Это рассылка/)
  })

  it('экранирует пользовательские данные', () => {
    const email = render('vacation_created', { requestId: 1, employeeName: '<script>Иванов</script>', startDate: '07.12.2026', endDate: '20.12.2026', days: 14 })
    assert.doesNotMatch(email.html, /<script>/)
    assert.match(email.html, /&lt;script&gt;Иванов&lt;\/script&gt;/)
  })

  it('шаблон администратора заменяет заголовок и лид, сохраняя рамку', () => {
    const data = {
      notificationCopy: { title: 'Своя заявка', body: 'Свой текст заявки' },
      requestId: 42, employeeId: 5, employeeName: 'Иванов Иван', startDate: '07.12.2026', endDate: '20.12.2026', days: 14,
    }
    const email = render('vacation_created', data)
    assert.equal(email.subject, 'Своя заявка')
    assert.match(email.html, /letter-spacing:1px[^>]*>Новая заявка</)
    assert.match(email.html, />Своя заявка</)
    assert.match(email.html, /Свой текст заявки/)
    assert.match(email.html, /Рассмотреть заявку/)
  })

  it('не ломается на неполных данных', () => {
    const email = render('survey_assigned', { title: 'Опрос без дедлайна' })
    assert.match(email.html, /Для вас доступен опрос/)
    assert.doesNotMatch(email.html, /Дедлайн/)
    assert.ok(email.text.length > 0)
  })
})
