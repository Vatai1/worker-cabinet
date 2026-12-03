import { ValidationError } from '../middleware/errors.js'

const VACATION_VARIABLES = ['employeeName', 'startDate', 'endDate']
const SAMPLE = {
  notificationTitle: 'Уведомление', employeeName: 'Иванов Иван', startDate: '01.12.2026', endDate: '14.12.2026',
  statusLabel: 'одобрена', comment: 'Комментарий руководителя', title: 'Название', author: 'Петров Пётр',
  message: 'Текст сообщения', deadline: '10.12.2026', date: '01.12.2026', departmentName: 'Отдел кадров',
}
const VARIABLE_LABELS = {
  notificationTitle: 'Исходный заголовок', employeeName: 'ФИО сотрудника', startDate: 'Начало отпуска',
  endDate: 'Окончание отпуска', statusLabel: 'Статус', comment: 'Комментарий', title: 'Название',
  author: 'Автор', message: 'Исходный текст', deadline: 'Срок', date: 'Дата', departmentName: 'Отдел',
}
const SAMPLE_VALUE_MAX_LENGTH = 500

const DEFINITIONS = [
  { type: 'vacation_created', name: 'Заявка на отпуск', body: '{{employeeName}}: {{startDate}} — {{endDate}}', variables: VACATION_VARIABLES },
  { type: 'vacation_status_changed', name: 'Статус отпуска', body: '{{employeeName}}: заявка {{statusLabel}} ({{startDate}} — {{endDate}})', variables: [...VACATION_VARIABLES, 'statusLabel', 'comment'] },
  { type: 'vacation_substitution', name: 'Замещение на отпуске', body: '{{employeeName}}: {{startDate}} — {{endDate}}', variables: VACATION_VARIABLES },
  { type: 'vacation_substitution_removed', name: 'Замещение отменено', body: 'Вы больше не замещаете на этом отпуске', variables: [] },
  { type: 'bug_report_new', name: 'Баг-репорт', body: '{{author}}', variables: ['title', 'author'] },
  { type: 'bug_report_update', name: 'Статус баг-репорта', body: '{{statusLabel}}', variables: ['title', 'statusLabel'] },
  { type: 'bug_report_reply', name: 'Ответ на баг-репорт', body: '{{message}}', variables: ['title', 'message'] },
  { type: 'document_assigned', name: 'Документ для ознакомления', body: 'Документ для ознакомления', variables: ['title'] },
  { type: 'survey_assigned', name: 'Новый опрос', body: 'Новый опрос', variables: ['title', 'deadline'] },
  { type: 'onboarding_task', name: 'Задача онбординга', body: 'Задача онбординга', variables: ['title'] },
  { type: 'timesheet_returned', name: 'Табель возвращён', body: '{{message}}', variables: ['message', 'date'] },
  { type: 'timesheet_reminder', name: 'Напоминание о табеле', body: '{{message}}', variables: ['message', 'date'] },
  { type: 'generic', name: 'Уведомление', body: '{{message}}', variables: ['title', 'message'] },
]

const STATUS_LABELS = {
  approved: 'одобрена', rejected: 'отклонена', new: 'новый', in_progress: 'в работе', resolved: 'решён', closed: 'закрыт',
}

export function renderTemplate(template, variables) {
  return template.replace(/{{\s*(\w+)\s*}}/g, (_, key) => Object.hasOwn(variables, key) ? String(variables[key] ?? '') : '')
}

export function validateNotificationTemplate(type, value) {
  const definition = DEFINITIONS.find(item => item.type === type)
  if (!definition) throw new ValidationError('Неизвестный тип уведомления')
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['title', 'body'].includes(key))) {
    throw new ValidationError('Укажите заголовок и текст уведомления')
  }
  const result = {}
  for (const [key, max] of [['title', 200], ['body', 5000]]) {
    const text = value[key]
    const label = key === 'title' ? 'Заголовок' : 'Текст'
    if (typeof text !== 'string' || !text.trim() || text.length > max) {
      throw new ValidationError(`${label} уведомления обязателен и не должен превышать ${max} символов`)
    }
    if (key === 'title' && /[\r\n]/.test(text)) throw new ValidationError('Заголовок должен быть в одну строку')
    const remainder = text.replace(/{{\s*(\w+)\s*}}/g, (_, variable) => {
      if (!['notificationTitle', ...definition.variables].includes(variable)) {
        throw new ValidationError(`Неизвестная переменная: {{${variable}}}`)
      }
      return ''
    })
    if (/[{}]/.test(remainder)) throw new ValidationError('Используйте переменные в формате {{имя}}')
    result[key] = text.trim()
  }
  return result
}

export function listNotificationTemplates(overrides = {}) {
  return DEFINITIONS.map(({ type, name, body, variables }) => ({
    type, name,
    variables: ['notificationTitle', ...variables].map(key => ({ key, label: VARIABLE_LABELS[key] || key })),
    defaults: { title: '{{notificationTitle}}', body },
    template: overrides[type] || null,
    sample: { ...SAMPLE, notificationTitle: name },
  }))
}

export function mergeNotificationSample(type, sample) {
  const base = notificationSample(type)
  if (!base) throw new ValidationError('Неизвестный тип уведомления')
  if (sample === undefined || sample === null) return base
  if (typeof sample !== 'object' || Array.isArray(sample)) throw new ValidationError('Некорректные демо-данные')
  const merged = { ...base }
  for (const [key, value] of Object.entries(sample)) {
    if (!Object.hasOwn(base, key)) throw new ValidationError('Неизвестное демо-значение')
    if (typeof value !== 'string' || value.length > SAMPLE_VALUE_MAX_LENGTH) throw new ValidationError('Демо-значение должно быть строкой до 500 символов')
    merged[key] = value
  }
  return merged
}

export function notificationSample(type) {
  const definition = DEFINITIONS.find(item => item.type === type)
  if (!definition) return null
  return { ...SAMPLE, notificationTitle: definition.name }
}

export function resolveNotificationTemplate(type, data, overrides = {}) {
  const definition = DEFINITIONS.find(item => item.type === type)
  const template = overrides[type]
  if (!definition || !template) return null
  const variables = {
    ...data,
    notificationTitle: data.subject || data.title || definition.name,
    statusLabel: STATUS_LABELS[data.status] || data.status || '',
    comment: data.reason || data.comment || '',
  }
  return { title: renderTemplate(template.title, variables), body: renderTemplate(template.body, variables) }
}
