import nodemailer from 'nodemailer'
import { getPushCopy } from '../config/notificationCopy.js'
import { getNotificationUrl } from '../config/notificationTarget.js'
import { renderVacationApprovedEmail, esc, paragraphs, parseDate, fullDate, WEEKDAY, dateObject } from './vacationApprovedEmail.js'
import { renderDesignedEmail, vacationPeriodFacts, weekendCalendar } from './notificationEmailDesign.js'

let transporter = null

export function isMailConfigured() {
  return !!process.env.MAIL_HOST
}

function getTransporter() {
  if (!transporter) {
    const port = Number(process.env.MAIL_PORT) || 465
    transporter = nodemailer.createTransport({
      host: process.env.MAIL_HOST,
      port,
      secure: process.env.MAIL_SECURE ? process.env.MAIL_SECURE === 'true' : port === 465,
      ...(process.env.MAIL_USER
        ? { auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASSWORD } }
        : {}),
      ignoreTLS: process.env.MAIL_IGNORE_TLS === 'true',
      pool: true,
      maxConnections: 2,
    })
  }
  return transporter
}

export async function sendEmail({ to, subject, html, text }) {
  return getTransporter().sendMail({
    from: process.env.MAIL_FROM || process.env.MAIL_USER,
    to,
    subject,
    html,
    text,
  })
}

function absoluteUrl(path) {
  const base = (process.env.APP_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '')
  if (!base || !path) return ''
  return path.startsWith('http') ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`
}

const BUG_STATUS = {
  new: { label: 'Новый', word: 'новое' },
  in_progress: { label: 'В работе', word: 'в работе' },
  resolved: { label: 'Решён', word: 'решена' },
  closed: { label: 'Закрыт', word: 'закрыто' },
}

const requestFacts = (data, durationSub) => {
  const period = vacationPeriodFacts(data)
  if (!period) return []
  const number = data.requestId ? `заявка №${esc(data.requestId)}` : ''
  return [
    { label: 'Период', value: period.period, sub: period.weekdays },
    { label: 'Длительность', value: esc(period.duration || 'См. заявку'), sub: durationSub ?? number },
  ]
}

const DESIGNS = {
  vacation_created: (d) => ({
    subject: 'Новая заявка на отпуск',
    module: 'Уведомление · Отпуск', tone: 'neutral', icon: '&#9998;', kicker: 'Новая заявка',
    heading: 'Новая заявка на отпуск',
    lead: `${esc(d.employeeName)} подал(а) заявку на отпуск. Решение можно принять в личном кабинете.`,
    facts: [
      { label: 'Сотрудник', value: esc(d.employeeName), sub: d.requestId ? `заявка №${esc(d.requestId)}` : '' },
      ...requestFacts(d),
    ],
    steps: [
      { title: 'Проверьте период.', text: 'Убедитесь, что даты не пересекаются с отпусками других сотрудников отдела.' },
      { title: 'Решение — в личном кабинете.', text: 'Заявку можно согласовать или отклонить с комментарием.' },
    ],
    linkText: 'Рассмотреть заявку',
  }),
  vacation_status_changed: (d) => {
    if (d.status !== 'rejected') {
      return {
        subject: `Заявка на отпуск ${d.status === 'approved' ? 'согласована' : 'отклонена'}`,
        module: 'Уведомление · Отпуск', tone: 'neutral', icon: '&#128077;', kicker: 'Статус заявки',
        heading: 'Статус заявки на отпуск', lead: '', facts: requestFacts(d),
      }
    }
    return {
      subject: 'Заявка на отпуск отклонена',
      module: 'Уведомление · Отпуск', tone: 'negative', icon: '&#215;', kicker: 'Заявка не согласована',
      heading: 'Заявка на отпуск <span style="color:#c0392b">отклонена</span>',
      lead: 'К сожалению, заявку на отпуск согласовать не получилось. Комментарий руководителя — под фактами, ниже.',
      facts: [
        ...requestFacts(d),
        { label: 'Статус', value: 'Отклонена', sub: 'дни остаются на балансе' },
      ],
      comment: d.reason || d.comment || '',
      steps: [
        { title: 'Отпуск никуда не делся.', text: 'Все дни остаются на балансе — выберите другие даты и подайте заявку снова.' },
        { title: 'Комментарий руководителя.', text: 'Причина отклонения указана выше — её видно и в истории заявки.' },
        { title: 'Нужна помощь?', text: 'Вопросы по датам можно обсудить с руководителем или службой поддержки личного кабинета.' },
      ],
      linkText: 'Выбрать другие даты',
    }
  },
  vacation_substitution: (d) => ({
    subject: 'Замещение на отпуске',
    module: 'Уведомление · Отпуск', tone: 'positive', icon: '&#128218;', kicker: 'Новая роль',
    heading: 'Вы назначены замещающим',
    lead: `На время отпуска ${esc(d.employeeName)} вы назначены замещающим сотрудником. Задачи и сроки на этот период — в личном кабинете.`,
    facts: [
      { label: 'Сотрудник', value: esc(d.employeeName) },
      ...requestFacts(d),
    ],
    calendar: weekendCalendar(parseDate(d.startDate), parseDate(d.endDate)),
    steps: [
      { title: 'Уточните задачи.', text: 'Договоритесь с сотрудником о передаче дел и сроках до начала отпуска.' },
      { title: 'Права доступа.', text: 'На время замещения вам будут доступны нужные разделы личного кабинета.' },
    ],
  }),
  vacation_substitution_removed: (d) => ({
    subject: 'Замещение отменено',
    module: 'Уведомление · Отпуск', tone: 'neutral', icon: '&#8635;', kicker: 'Изменение',
    heading: 'Замещение отменено',
    lead: 'Вы больше не замещаете на этом отпуске. Замещающий назначен другой сотрудник.',
    facts: [
      { label: 'Сотрудник', value: esc(d.employeeName) },
      ...requestFacts(d),
      { label: 'Статус', value: 'Отменено', sub: 'замещающий назначен заново' },
    ],
    steps: [
      { title: 'Передайте дела.', text: 'Если вы уже начали получать задачи по замещению, передайте их новому замещающему.' },
    ],
  }),
  bug_report_new: (d) => ({
    subject: d.title,
    module: 'Уведомление · Обратная связь', tone: 'warning', icon: '&#9888;', kicker: 'Новое сообщение',
    heading: 'Новое сообщение об ошибке',
    lead: `${esc(d.author)} сообщил(а) об ошибке: «${esc(d.title)}». Сообщение ждёт обработки в панели администратора.`,
    facts: [
      { label: 'Автор', value: esc(d.author) },
      { label: 'Тема', value: esc(d.title), sub: d.reportId ? `сообщение №${esc(d.reportId)}` : '' },
      { label: 'Статус', value: 'Новый', sub: 'ждёт обработки' },
    ],
    steps: [
      { title: 'Откройте сообщение.', text: 'Описание ошибки и шаги воспроизведения — в панели администратора.' },
      { title: 'Обновите статус.', text: 'Когда начнёте разбираться, смените статус на «в работе», чтобы автор видел прогресс.' },
    ],
  }),
  bug_report_update: (d) => {
    const status = BUG_STATUS[d.status] || { label: String(d.status || ''), word: String(d.status || '') }
    const done = d.status === 'resolved' || d.status === 'closed'
    return {
      subject: d.title,
      module: 'Уведомление · Обратная связь', tone: done ? 'positive' : 'neutral', icon: done ? '&#10003;' : '&#8635;', kicker: 'Статус обновлён',
      heading: d.status === 'resolved' ? 'Ошибка решена' : d.status === 'closed' ? 'Сообщение закрыто' : 'Статус сообщения обновлён',
      lead: `Статус вашего сообщения об ошибке изменился: «${esc(d.title)}» — <b style="color:${done ? '#2e9e4f' : '#0f4c81'}">${esc(status.word)}</b>.${d.status === 'resolved' ? ' Проверьте, пожалуйста, что всё работает.' : ''}`,
      facts: [
        { label: 'Тема', value: esc(d.title), sub: d.reportId ? `сообщение №${esc(d.reportId)}` : '' },
        { label: 'Статус', value: esc(status.label) },
        { label: 'Следующий шаг', value: d.status === 'resolved' ? 'Проверка' : 'Открыть сообщение', sub: d.status === 'resolved' ? 'подтвердите решение' : 'статус виден в кабинете' },
      ],
      steps: [
        { title: 'Проверьте исправление.', text: 'Откройте страницу, на которой возникала ошибка, и убедитесь, что всё работает.' },
        { title: 'Если проблема вернулась.', text: 'Ответьте в том же сообщении — оно снова откроется со статусом «в работе».' },
      ],
    }
  },
  bug_report_reply: (d) => ({
    subject: `Ответ на сообщение об ошибке: ${d.title || ''}`.trim(),
    module: 'Уведомление · Обратная связь', tone: 'neutral', icon: '&#128172;', kicker: 'Ответ поддержки',
    heading: 'Ответ по вашему сообщению',
    lead: `По вашему сообщению об ошибке «${esc(d.title)}» поступил ответ:`,
    facts: [
      { label: 'Тема', value: esc(d.title), sub: d.reportId ? `сообщение №${esc(d.reportId)}` : '' },
      { label: 'Статус', value: 'Есть ответ', sub: 'от службы поддержки' },
      { label: 'Диалог', value: 'В уведомлениях', sub: 'переписка сохранена' },
    ],
    comment: d.message || '',
    steps: [
      { title: 'Продолжите диалог.', text: 'Если ответ не решает вопрос, продолжите переписку в разделе уведомлений.' },
    ],
  }),
  document_assigned: (d) => ({
    subject: d.title,
    module: 'Уведомление · Документы', tone: 'neutral', icon: '&#128196;', kicker: 'Ознакомление',
    heading: 'Документ для ознакомления',
    lead: `Вам назначен документ для ознакомления: «${esc(d.title)}». Отметка об ознакомлении сохранится автоматически.`,
    facts: [
      { label: 'Документ', value: esc(d.title), sub: d.documentId ? `карточка №${esc(d.documentId)}` : '' },
      { label: 'Действие', value: 'Прочитать', sub: 'отметка сохранится' },
    ],
    steps: [
      { title: 'Ознакомьтесь.', text: 'Прочитайте документ и нажмите «Ознакомлен(а)» — отметка с датой сохранится в системе.' },
      { title: 'Срок.', text: 'Ознакомление доступно в любое время из раздела «Документы».' },
    ],
    linkText: 'Открыть документ',
  }),
  survey_assigned: (d) => {
    const deadline = parseDate(d.deadline)
    const facts = [{ label: 'Опрос', value: esc(d.title), sub: d.surveyId ? `опрос №${esc(d.surveyId)}` : '' }]
    if (deadline) facts.push({ label: 'Дедлайн', value: esc(fullDate(deadline)), sub: esc(WEEKDAY.format(dateObject(deadline))) })
    return {
      subject: 'Новый опрос',
      module: 'Уведомление · Опросы', tone: 'positive', icon: '&#128202;', kicker: 'Новый опрос',
      heading: 'Для вас доступен опрос',
      lead: `Вам назначен опрос «${esc(d.title)}». Он займёт немного времени, а ответы помогут сделать кабинет удобнее.`,
      facts,
      steps: [
        { title: 'Пройдите до дедлайна.', text: deadline ? `Опрос открыт до ${fullDate(deadline)} и займёт несколько минут.` : 'Опрос займёт несколько минут.' },
        { title: 'Анонимно.', text: 'Ответы собираются обезличенно — честность приветствуется.' },
      ],
      linkText: 'Пройти опрос',
    }
  },
  onboarding_task: (d) => ({
    subject: d.title,
    module: 'Уведомление · Адаптация', tone: 'positive', icon: '&#127891;', kicker: 'Адаптация',
    heading: 'Задача адаптации',
    lead: `В вашей программе адаптации новая задача: «${esc(d.title)}». Выполните её, чтобы двигаться дальше по плану.`,
    facts: [
      { label: 'Задача', value: esc(d.title), sub: d.taskId ? `задача №${esc(d.taskId)}` : '' },
      { label: 'Действие', value: 'Ознакомиться', sub: 'кнопка в задаче' },
    ],
    steps: [
      { title: 'Откройте задачу.', text: 'Прочитайте материал и отметьте задачу выполненной.' },
      { title: 'План адаптации.', text: 'Прогресс по всем этапам виден в разделе «Адаптация».' },
    ],
  }),
  timesheet_reminder: (d) => {
    const date = parseDate(d.date)
    return {
      subject: d.subject || 'Не забудьте отправить табель',
      module: 'Уведомление · Табель', tone: 'warning', icon: '&#9200;', kicker: 'Напоминание',
      heading: 'Табель ещё не отправлен',
      lead: `${paragraphs(d.message || 'Табель ещё не отправлен HR.')}<br>Проверьте отметки сотрудников и отправьте день на проверку.`,
      facts: [
        ...(date ? [{ label: 'Период', value: esc(fullDate(date)), sub: esc(WEEKDAY.format(new Date(`${date}T00:00:00Z`))) }] : []),
        { label: 'Статус', value: 'Черновик', sub: 'не отправлен' },
      ],
      steps: [
        { title: 'Проверьте отметки.', text: 'Убедитесь, что часы и дни сотрудников отмечены верно.' },
        { title: 'Отправьте на проверку.', text: 'После отправки табель уйдёт HR — до этого дня он останется черновиком.' },
      ],
      linkText: 'Открыть табель',
    }
  },
  timesheet_returned: (d) => {
    const date = parseDate(d.date)
    return {
      subject: d.subject || 'Табель возвращён на доработку',
      module: 'Уведомление · Табель', tone: 'negative', icon: '&#8635;', kicker: 'На исправление',
      heading: 'Табель возвращён на исправление',
      lead: date ? `HR вернул табель за ${esc(fullDate(date))}. Причина возврата — ниже.` : 'HR вернул табель на доработку. Причина возврата — ниже.',
      facts: [
        ...(date ? [{ label: 'Период', value: esc(fullDate(date)), sub: esc(WEEKDAY.format(new Date(`${date}T00:00:00Z`))) }] : []),
        { label: 'Статус', value: 'Возвращён', sub: 'нужно исправить' },
      ],
      comment: d.message || '',
      steps: [
        { title: 'Откройте табель.', text: 'Найдите отметки за возвращённый день — причина возврата указана выше.' },
        { title: 'Исправьте и отправьте.', text: 'После исправления табель снова уйдёт на проверку HR.' },
      ],
      linkText: 'Исправить табель',
    }
  },
  mailing: (d) => ({
    subject: d.title || 'Рассылка',
    module: 'Рассылка', tone: 'neutral', icon: '&#128227;', kicker: 'Рассылка',
    heading: esc(d.title || 'Рассылка'),
    comment: d.message || '',
    images: d.imageUrls || [],
    noLink: true,
    mailing: true,
  }),
}

export function renderEmail(notification) {
  const data = notification.data || {}
  const designed = DESIGNS[notification.type]?.(data)
  const { title, body } = getPushCopy(notification.type, data)
  const subject = data.notificationCopy ? title : designed?.subject ?? title
  const link = designed?.noLink ? '' : absoluteUrl(getNotificationUrl(notification.type, data, notification.user_id) || '/notifications')

  if (notification.type === 'vacation_status_changed' && data.status === 'approved') {
    return renderVacationApprovedEmail({ data, subject, message: data.notificationCopy?.body, link, editable: !!notification.preview })
  }

  const spec = designed ?? {
    module: 'Уведомление', tone: 'neutral', icon: '&#128276;', kicker: 'Уведомление',
    heading: esc(subject), lead: paragraphs(body || data.message),
  }
  if (data.notificationCopy) {
    spec.heading = esc(subject)
    spec.lead = paragraphs(body)
  }
  return {
    subject,
    ...renderDesignedEmail({ ...spec, subject, link, editable: !!notification.preview }),
  }
}
