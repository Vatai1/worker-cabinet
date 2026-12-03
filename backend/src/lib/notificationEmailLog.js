import { query } from '../config/database.js'
import { ValidationError } from '../middleware/errors.js'
import { renderEmail } from './notificationEmail.js'

const STATUSES = ['pending', 'processing', 'sent', 'failed', 'cancelled']

export async function listEmailLog({ page = '1', limit = '20', status = '', search = '' } = {}) {
  if (!['string', 'number'].includes(typeof page) || !['string', 'number'].includes(typeof limit)
    || !/^\d+$/.test(String(page)) || !Number.isSafeInteger(Number(page) * Number(limit)) || Number(page) < 1
    || !/^\d+$/.test(String(limit)) || Number(limit) < 1 || Number(limit) > 100) {
    throw new ValidationError('Некорректные параметры страницы журнала')
  }
  if (status && !STATUSES.includes(status)) throw new ValidationError('Неизвестный статус письма')
  if (typeof search !== 'string' || search.length > 200) throw new ValidationError('Поисковый запрос не должен превышать 200 символов')
  const conditions = ["n.channel = 'email'"]
  const params = []
  if (status) {
    params.push(status)
    conditions.push(`n.status = $${params.length}`)
  }
  if (search.trim()) {
    params.push(`%${search.trim().replace(/[\\%_]/g, '\\$&')}%`)
    const position = params.length
    conditions.push(`(COALESCE(n.email_recipient, u.email, '') ILIKE $${position}
      OR COALESCE(n.email_subject, n.data->'notificationCopy'->>'title', n.data->>'subject', n.data->>'title', '') ILIKE $${position}
      OR concat_ws(' ', u.last_name, u.first_name, u.middle_name) ILIKE $${position})`)
  }
  const from = `FROM notification_queue n LEFT JOIN users u ON u.id = n.user_id WHERE ${conditions.join(' AND ')}`
  const count = await query(`SELECT COUNT(*)::int AS total ${from}`, params)
  const result = await query(
    `SELECT n.id, n.type, n.data, n.status, n.attempts, n.error, n.created_at, n.sent_at, n.next_attempt_at,
       n.email_last_attempt_at, n.email_message_id, n.email_subject,
       COALESCE(n.email_recipient, u.email) AS recipient, concat_ws(' ', u.last_name, u.first_name, u.middle_name) AS recipient_name
     ${from} ORDER BY n.created_at DESC, n.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, Number(limit), (Number(page) - 1) * Number(limit)]
  )
  return {
    emails: result.rows.map(({ data, email_subject, ...row }) => {
      let subject = email_subject
      if (!subject) {
        try { subject = renderEmail({ type: row.type, data }).subject }
        catch { subject = data?.subject || data?.title || 'Уведомление' }
      }
      return { ...row, subject }
    }),
    total: count.rows[0].total, page: Number(page), limit: Number(limit),
  }
}
