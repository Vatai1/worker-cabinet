import { DAY_MONTH, WEEKDAY, calendarMarkup, dateObject, esc, numberOfDays, paragraphs, parseDate } from './vacationApprovedEmail.js'
import { addCalendarDays } from './vacationEmailDetails.js'
import { isHolidayDay, isNonWorkingDay } from './workingCalendar.js'

const FONT = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const TONES = {
  neutral: { strip: '#0f4c81', circle: '#eef4fb', accent: '#0f4c81' },
  positive: { strip: '#2e9e4f', circle: '#e6f5ec', accent: '#2e9e4f' },
  negative: { strip: '#c0392b', circle: '#fbeaea', accent: '#c0392b' },
  warning: { strip: '#b7791f', circle: '#fdf3e3', accent: '#b7791f' },
}

const HEAD = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>{{subject}}</title>
<style>
  body { margin: 0; padding: 0; background-color: #eef2f7; }
  table { border-collapse: collapse; }
  img { border: 0; }
  a { text-decoration: none; }

  @media only screen and (max-width: 640px) {
    .container { width: 100% !important; }
    .px { padding-left: 20px !important; padding-right: 20px !important; }
    .stack { display: block !important; width: 100% !important; box-sizing: border-box; }
    .stack-td { display: block !important; width: 100% !important; box-sizing: border-box; border-left:none !important; border-right:none !important; border-bottom:1px solid #dde7f1 !important; }
    .stack-td-last { border-bottom:none !important; }
    .fact-label { font-size: 12px !important; padding-top: 2px !important; }
    .fact-value { font-size: 16px !important; }
    .cal-cell { padding: 8px 2px !important; }
    .cal-num { font-size: 14px !important; }
    .cal-wd { font-size: 9px !important; }
    .h1 { font-size: 22px !important; }
    .btn a { display: block !important; font-size: 15px !important; padding: 14px 12px !important; }
  }
</style>
</head>
<body style="margin:0; padding:0; background-color:#eef2f7;">`

function factRow(facts) {
  if (!facts.length) return ''
  const width = facts.length === 1 ? 100 : Math.floor(100 / facts.length)
  const cells = facts.map((fact, index) => {
    const last = index === facts.length - 1
    const borders = index === 0 ? '' : 'border-left:1px solid #dde7f1; border-right:1px solid #dde7f1;'
    const sub = fact.sub ? `<div style="${FONT};font-size:12px;color:#7a8ba1;padding-top:3px">${esc(fact.sub)}</div>` : ''
    return `<td class="stack-td${last ? ' stack-td-last' : ''}" width="${width}%" valign="top" style="padding:6px 10px;${borders}">
                    <div class="fact-label" style="${FONT};font-size:11px;font-weight:bold;color:#7a8ba1;text-transform:uppercase;letter-spacing:0.6px;padding-bottom:4px">${esc(fact.label)}</div>
                    <div class="fact-value" style="${FONT};font-size:16px;font-weight:bold;color:#0f4c81">${fact.value}</div>
                    ${sub}
                  </td>`
  }).join('')
  return `<tr>
      <td class="px" style="padding:24px 40px 0 40px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f8fc; border-radius:12px;">
          <tr>
            <td style="padding:20px 22px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>${cells}</tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>`
}

function nextSteps(steps) {
  if (!steps.length) return ''
  const rows = steps.map((step, index) => `<tr>
      <td width="34" valign="top" style="vertical-align:top;padding:0 10px 14px 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td align="center" valign="middle" width="26" height="26" style="width:26px;height:26px;background-color:#0f4c81;border-radius:50%;${FONT};font-size:13px;font-weight:bold;color:#ffffff;line-height:26px;text-align:center">${index + 1}</td>
      </tr></table></td>
      <td valign="top" style="${FONT};font-size:14px;line-height:1.55;color:#41546c;padding:2px 0 14px 0"><b style="color:#1a2b40">${esc(step.title)}</b> ${esc(step.text)}</td>
    </tr>`).join('')
  return `<tr>
      <td class="px" style="padding:28px 40px 0 40px;">
        <div style="${FONT};font-size:13px;font-weight:bold;color:#1a2b40;text-transform:uppercase;letter-spacing:0.8px;padding-bottom:12px;">Что дальше</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>
      </td>
    </tr>`
}

export function renderDesignedEmail({
  subject, preheader, module: moduleBadge, tone = 'neutral', icon, kicker, heading, lead = '',
  facts = [], comment = '', images = [], steps = [], calendar = '', link = '', linkText = 'Открыть в личном кабинете', mailing = false, editable = false,
}) {
  const colors = TONES[tone] || TONES.neutral
  const commentMarkup = comment
    ? `<tr><td class="px" style="padding:20px 40px 0 40px;${FONT};font-size:14px;line-height:1.55;color:#41546c">${mailing ? paragraphs(comment) : `<b>Комментарий:</b> ${paragraphs(comment)}`}</td></tr>`
    : ''
  const imagesMarkup = images.map(url => `<tr><td class="px" style="padding:14px 40px 0 40px"><img src="${esc(url)}" alt="" style="width:100%;max-width:520px;border-radius:10px;display:block"></td></tr>`).join('')
  const actionMarkup = link ? `<tr><td class="px" align="center" style="padding:30px 40px 8px 40px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td class="btn" align="center" style="background-color:#0f4c81;border-radius:8px">
        <a href="${esc(link)}" style="display:inline-block;padding:14px 34px;${FONT};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px">${esc(linkText)}</a>
      </td></tr></table>
      <div style="${FONT};font-size:12px;color:#7a8ba1;padding-top:10px">Если кнопка не работает, скопируйте ссылку в браузер: <a href="${esc(link)}" style="color:#0f4c81;text-decoration:underline;word-break:break-all">${esc(link)}</a></div>
    </td></tr>` : ''
  const footer = mailing
    ? 'Это рассылка из личного кабинета работника. Ответ на письмо не дойдёт до отправителя — вопросы задавайте через службу поддержки.'
    : 'Это автоматическое уведомление из личного кабинета работника — отвечать на него не нужно.<br>Вопросы: служба поддержки личного кабинета.'
  const html = `${HEAD.replace('{{subject}}', esc(subject))}


<div style="display:none; max-height:0; overflow:hidden; mso-hide:all;">${esc(preheader || subject)}</div>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#eef2f7;">
<tr>
<td align="center" style="padding:24px 12px;">

  <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" align="center"><tr><td><![endif]-->
  <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" style="width:600px; max-width:100%; background-color:#ffffff; border-radius:14px; overflow:hidden; box-shadow:0 2px 10px rgba(15,44,80,0.08);">

    <tr>
      <td style="background-color:#0f4c81; padding:22px 32px;" class="px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td align="left" style="${FONT}; font-size:15px; font-weight:bold; color:#ffffff; letter-spacing:0.3px;">
              Личный кабинет работника
            </td>
            <td align="right" style="${FONT}; font-size:12px; color:#bcd2e8;">
              ${esc(moduleBadge)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr><td style="height:4px; background-color:${colors.strip}; font-size:0; line-height:0;">&nbsp;</td></tr>

    <tr>
      <td class="px" style="padding:34px 40px 0 40px;">
        <table role="presentation" cellpadding="0" cellspacing="0">
          <tr>
            <td width="56" valign="top" style="vertical-align:top;">
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="center" valign="middle" width="52" height="52" style="width:52px; height:52px; background-color:${colors.circle}; border-radius:50%; ${FONT}; font-size:26px; line-height:52px; color:${colors.accent}; text-align:center; font-weight:bold;">
                    ${icon}
                  </td>
                </tr>
              </table>
            </td>
            <td valign="middle" style="vertical-align:middle; padding-left:16px;">
              <div style="${FONT}; font-size:13px; font-weight:bold; color:${colors.accent}; text-transform:uppercase; letter-spacing:1px; padding-bottom:5px;">${esc(kicker)}</div>
              <div class="h1" ${editable ? 'data-editable="title"' : ''} style="${FONT}; font-size:27px; font-weight:bold; color:#1a2b40; line-height:1.25;">
                ${heading}
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>${lead ? `
    <tr>
      <td class="px" ${editable ? 'data-editable="body"' : ''} style="padding:16px 40px 0 40px; ${FONT}; font-size:15px; line-height:1.6; color:#41546c;">
        ${lead}
      </td>
    </tr>` : ''}${factRow(facts)}${calendar}${commentMarkup}${imagesMarkup}${actionMarkup}${nextSteps(steps)}
    <tr>
      <td class="px" style="padding:30px 40px 30px 40px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td style="border-top:1px solid #e3eaf1; padding-top:18px; ${FONT}; font-size:12px; line-height:1.6; color:#8b99ab;">
              ${footer}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
  <!--[if mso]></td></tr></table><![endif]-->

</td>
</tr>
</table>

</body>
</html>`

  const plain = value => String(value ?? '')
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
  const factsText = facts.filter(fact => fact.value).map(fact => `${fact.label}: ${plain(fact.value)}${fact.sub ? ` (${plain(fact.sub)})` : ''}`).join('\n')
  const stepsText = steps.length ? `Что дальше\n${steps.map((step, index) => `${index + 1}. ${step.title} ${step.text}`).join('\n')}` : ''
  const text = [
    plain(lead),
    factsText,
    comment && (mailing ? '' : `Комментарий: ${comment}`),
    mailing ? comment : '',
    link,
    stepsText,
  ].filter(Boolean).join('\n\n')
  return { html, text }
}

export function vacationPeriodFacts(data, { durationLabel } = {}) {
  const start = parseDate(data.startDate)
  const end = parseDate(data.endDate)
  if (!start || !end) return null
  const sameYear = start.slice(0, 4) === end.slice(0, 4)
  const period = sameYear
    ? `${esc(start.slice(0, 7) === end.slice(0, 7) ? dateObject(start).getUTCDate() : DAY_MONTH.format(dateObject(start)))} – ${esc(DAY_MONTH.format(dateObject(end)))}<br>${end.slice(0, 4)} года`
    : esc(`${start} — ${end}`)
  const weekdays = `${WEEKDAY.format(dateObject(start))} — ${WEEKDAY.format(dateObject(end))}`
  const days = Number(data.days) || (start && end ? Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1 : NaN)
  const duration = durationLabel ?? (Number.isFinite(days) && days > 0 ? numberOfDays(days) : '')
  return { start, end, period, weekdays, duration }
}

export function weekendCalendar(start, end) {
  if (!start || !end) return ''
  const nonWorkingDays = []
  const holidays = []
  for (let day = start; day <= end && nonWorkingDays.length < 90; day = addCalendarDays(day, 1)) {
    if (isNonWorkingDay(day)) nonWorkingDays.push(day)
    if (isHolidayDay(day)) holidays.push(day)
  }
  return calendarMarkup({ startDate: start, endDate: end, nonWorkingDays, holidays })
}
