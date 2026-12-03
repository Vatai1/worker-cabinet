import { query } from './database.js'
import { resolveNotificationTemplate } from './notificationTemplates.js'
import { prepareVacationEmailData } from '../lib/vacationEmailDetails.js'

const NO_PUSH_TYPES = ['mailing', 'generic', 'timesheet_returned', 'timesheet_reminder']

async function getModule(db) {
  const result = await db.query("SELECT is_enabled, settings FROM modules WHERE code = 'notifications'")
  return result.rows[0]
}

function notificationData(type, data, settings) {
  const { notificationCopy: discardedCopy, ...original } = data || {}
  const copy = resolveNotificationTemplate(type, original, settings?.contentTemplates)
  return copy ? { ...original, notificationCopy: copy } : original
}

export async function getUnreadCount(userId) {
  const result = await query(
    'SELECT COUNT(*)::int AS count FROM notification_queue WHERE user_id = $1 AND read_at IS NULL',
    [userId]
  )
  return result.rows[0].count
}

function deliveryState(type, channel) {
  return {
    status: channel === 'email' ? 'pending' : 'sent',
    pushStatus: NO_PUSH_TYPES.includes(type) ? null : 'pending',
  }
}

export async function notify({ userId, type, data, channel = 'email', db = { query } }) {
  const module = await getModule(db)
  if (type !== 'timesheet_returned' && !module?.is_enabled) return null
  const prepared = await prepareVacationEmailData({ userId, type, data, db })
  const { status, pushStatus } = deliveryState(type, channel)
  const result = await db.query(
    `INSERT INTO notification_queue (user_id, type, channel, data, status, push_status)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [userId, type, channel, JSON.stringify(notificationData(type, prepared, module?.settings)), status, pushStatus]
  )
  return result.rows[0].id
}

export async function notifyBatch({ userIds, type, data, channel = 'email', db = { query } }) {
  if (userIds.length === 0) return []
  const module = await getModule(db)
  if (!module?.is_enabled) return []
  const { status, pushStatus } = deliveryState(type, channel)
  const result = await db.query(
    `INSERT INTO notification_queue (user_id, type, channel, data, status, push_status)
     SELECT u, $2, $3, $4, $5, $6 FROM unnest($1::int[]) AS u
     RETURNING id`,
    [[...new Set(userIds.map(Number))], type, channel, JSON.stringify(notificationData(type, data, module.settings)), status, pushStatus]
  )
  return result.rows.map((r) => r.id)
}
