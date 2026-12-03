import { readFileSync } from 'node:fs'
import { addCalendarDays } from './vacationEmailDetails.js'
import { isHolidayDay, isNonWorkingDay } from './workingCalendar.js'

const TEMPLATE = readFileSync(new URL('../templates/vacation-approved.html', import.meta.url), 'utf8')
const FONT = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const FULL_DATE = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const WEEKDAY = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: 'UTC' })
const SHORT_WEEKDAY = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' })
const DAY_MONTH = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })

const esc = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const paragraphs = value => esc(value).replace(/\n/g, '<br>')
const dateObject = day => new Date(`${day}T00:00:00Z`)
const fullDate = day => FULL_DATE.format(dateObject(day)).replace(/ г\.$/, ' года')

export { esc, paragraphs, dateObject, fullDate, DAY_MONTH, WEEKDAY }

export function parseDate(value) {
  if (typeof value !== 'string') return null
  const russian = value.match(/^(\d{2})\.(\d{2})\.(\d{4})$/)
  const iso = russian ? `${russian[3]}-${russian[2]}-${russian[1]}` : value
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const date = dateObject(iso)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null
}

export function numberOfDays(count) {
  const form = new Intl.PluralRules('ru').select(count)
  return `${count} ${form === 'one' ? 'календарный день' : form === 'few' ? 'календарных дня' : 'календарных дней'}`
}

export function calendarMarkup(details) {
  if (!details.startDate || !details.endDate) return ''
  const nonWorking = new Set(details.nonWorkingDays || [])
  const holidays = new Set(details.holidays || [])
  const days = []
  for (let day = details.startDate; day <= details.endDate && days.length < 42; day = addCalendarDays(day, 1)) days.push(day)
  if (!days.length) return ''
  const rows = []
  const columns = days.length <= 8 ? days.length : 7
  for (let offset = 0; offset < days.length; offset += columns) {
    rows.push(`<tr>${days.slice(offset, offset + columns).map(day => {
      const rest = nonWorking.has(day)
      const holiday = rest && holidays.has(day)
      const date = dateObject(day)
      return `<td class="cal-cell" align="center" width="${100 / columns}%" style="padding:10px 2px;background-color:${rest ? '#dbe6f2' : '#0f4c81'};border:1px solid #ffffff">
        <div class="cal-wd" style="${FONT};font-size:10px;color:${holiday ? '#c0392b' : rest ? '#5a738e' : '#bcd2e8'};padding-bottom:3px">${esc(SHORT_WEEKDAY.format(date).toUpperCase())}</div>
        <div class="cal-num" style="${FONT};font-size:16px;font-weight:bold;color:${holiday ? '#c0392b' : rest ? '#5a738e' : '#ffffff'}">${date.getUTCDate()}</div>
        <div style="${FONT};font-size:9px;color:${rest ? '#5a738e' : '#bcd2e8'}">${esc(new Intl.DateTimeFormat('ru-RU', { month: 'short', timeZone: 'UTC' }).format(date))}</div>
      </td>`
    }).join('')}</tr>`)
  }
  const limited = days.at(-1) < details.endDate
  return `<tr><td class="px" style="padding:26px 40px 0 40px">
    <div style="${FONT};font-size:13px;font-weight:bold;color:#1a2b40;padding-bottom:10px">${limited ? 'Первые 42 дня отпуска' : 'Ваш отпуск по дням'}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:10px;overflow:hidden">${rows.join('')}</table>
    <div style="${FONT};font-size:11px;color:#7a8ba1;line-height:1.5;margin-top:8px">
      <span style="display:inline-block;width:12px;height:12px;background-color:#0f4c81;border-radius:2px;vertical-align:-2px">&nbsp;</span>&nbsp;дни отпуска
      &nbsp;·&nbsp;<span style="display:inline-block;width:12px;height:12px;background-color:#dbe6f2;border-radius:2px;vertical-align:-2px">&nbsp;</span>&nbsp;выходные
      &nbsp;·&nbsp;<span style="${FONT};font-size:11px;font-weight:bold;color:#c0392b">12</span>&nbsp;красные числа — праздники
    </div>
  </td></tr>`
}

function nextSteps(details) {
  const steps = []
  if (details.vacationTypeCode === 'annual_paid') {
    steps.push({ title: 'Отпускные придут до начала отпуска.', text: 'Дату выплаты уточняйте в бухгалтерии.' })
  }
  steps.push(
    { title: 'Подготовьтесь к отсутствию.', text: 'Передайте текущие задачи коллегам, согласуйте дедлайны с руководителем и включите автоответ в почте с датами вашего отсутствия.' },
    { title: 'Планы изменились?', text: 'Даты отпуска можно перенести — подайте заявление о переносе в личном кабинете, и оно снова уйдёт на согласование.' }
  )
  return {
    text: steps.map((step, index) => `${index + 1}. ${step.title} ${step.text}`).join('\n'),
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${steps.map((step, index) => `<tr>
      <td width="34" valign="top" style="vertical-align:top;padding:0 10px 14px 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td align="center" valign="middle" width="26" height="26" style="width:26px;height:26px;background-color:#0f4c81;border-radius:50%;${FONT};font-size:13px;font-weight:bold;color:#ffffff;line-height:26px;text-align:center">${index + 1}</td>
      </tr></table></td>
      <td valign="top" style="${FONT};font-size:14px;line-height:1.55;color:#41546c;padding:2px 0 14px 0"><b style="color:#1a2b40">${esc(step.title)}</b> ${esc(step.text)}</td>
    </tr>`).join('')}</table>`,
  }
}

export function renderVacationApprovedEmail({ data, subject, message, link, editable = false }) {
  const details = data.vacationDetails || {}
  const start = parseDate(details.startDate || data.startDate)
  const end = parseDate(details.endDate || data.endDate)
  const returnDate = parseDate(details.returnDate)
  const period = start && end ? `${fullDate(start)} — ${fullDate(end)}` : `${data.startDate || '—'} — ${data.endDate || '—'}`
  const periodMarkup = start && end && start.slice(0, 4) === end.slice(0, 4)
    ? `${esc(start.slice(0, 7) === end.slice(0, 7) ? dateObject(start).getUTCDate() : DAY_MONTH.format(dateObject(start)))} – ${esc(DAY_MONTH.format(dateObject(end)))}<br>${end.slice(0, 4)} года`
    : esc(period)
  const duration = Number(details.days ?? data.days)
  const durationText = Number.isFinite(duration) && duration > 0 ? numberOfDays(duration) : 'См. заявку'
  const lead = message ?? `Ваша заявка на отпуск согласована.${start ? ` Отдых начинается ${fullDate(start)}.` : ''} Ниже — ключевые даты и напоминания к началу отпуска.`
  const steps = nextSteps(details)
  const comment = data.reason || data.comment
  const calendarDetails = { ...details, startDate: start, endDate: end }
  if (!details.nonWorkingDays) {
    if (editable && start && end) {
      const nonWorkingDays = []
      const holidays = []
      for (let day = start; day <= end && nonWorkingDays.length < 90; day = addCalendarDays(day, 1)) {
        if (isNonWorkingDay(day)) nonWorkingDays.push(day)
        if (isHolidayDay(day)) holidays.push(day)
      }
      calendarDetails.nonWorkingDays = nonWorkingDays
      calendarDetails.holidays = holidays
    } else {
      calendarDetails.endDate = null
    }
  }
  const values = {
    subject: esc(subject),
    heading: data.notificationCopy ? esc(subject) : 'Заявка на отпуск <span style="color:#2e9e4f">согласована</span>',
    preheader: esc(`${period}. ${durationText}.${returnDate ? ` Выход на работу ${fullDate(returnDate)}.` : ''}`),
    lead: paragraphs(lead), period: periodMarkup,
    headingAttr: editable && data.notificationCopy ? ' data-editable="title"' : '',
    leadAttr: editable && message != null ? ' data-editable="body"' : '',
    periodWeekdays: start && end ? esc(`${WEEKDAY.format(dateObject(start))} — ${WEEKDAY.format(dateObject(end))}`) : '',
    duration: esc(durationText),
    workingDays: Number.isInteger(details.workingDays) ? `Рабочих дней в периоде: ${details.workingDays}` : '',
    returnDate: returnDate ? `${esc(DAY_MONTH.format(dateObject(returnDate)))}<br>${returnDate.slice(0, 4)} года` : 'См. заявку',
    returnWeekday: returnDate ? esc(WEEKDAY.format(dateObject(returnDate))) : '',
    calendar: calendarMarkup(calendarDetails),
    comment: comment ? `<tr><td class="px" style="padding:20px 40px 0 40px;${FONT};font-size:14px;line-height:1.55;color:#41546c"><b>Комментарий:</b> ${paragraphs(comment)}</td></tr>` : '',
    action: link ? `<tr><td class="px" align="center" style="padding:30px 40px 8px 40px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td class="btn" align="center" style="background-color:#0f4c81;border-radius:8px">
        <a href="${esc(link)}" style="display:inline-block;padding:14px 34px;${FONT};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px">Открыть в личном кабинете</a>
      </td></tr></table>
      <div style="${FONT};font-size:12px;color:#7a8ba1;padding-top:10px">Если кнопка не работает, скопируйте ссылку в браузер: <a href="${esc(link)}" style="color:#0f4c81;text-decoration:underline;word-break:break-all">${esc(link)}</a></div>
    </td></tr>` : '',
    nextSteps: steps.html,
  }
  return {
    subject,
    html: TEMPLATE.replace(/{{(\w+)}}/g, (_, key) => values[key] || ''),
    text: [lead, `Период отпуска: ${period}`, `Длительность: ${durationText}`, returnDate && `Выход на работу: ${fullDate(returnDate)}`, comment && `Комментарий: ${comment}`, link, `Что дальше\n${steps.text}`, 'Это автоматическое уведомление, отвечать на него не нужно.'].filter(Boolean).join('\n\n'),
  }
}
