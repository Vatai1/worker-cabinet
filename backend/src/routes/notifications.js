import express from 'express'
import { query } from '../config/database.js'
import { authenticateToken } from '../middleware/auth.js'
import { asyncHandler } from '../middleware/errors.js'
import { sendToUser } from '../config/ws.js'
import { getUnreadCount } from '../config/notifications.js'

async function pushUnreadCount(userId) {
  sendToUser(userId, 'notification', { unreadCount: await getUnreadCount(userId) }).catch(() => {})
}

const router = express.Router()

/**
 * @swagger
 * /notifications/my:
 *   get:
 *     tags: [Notifications]
 *     summary: Получить уведомления текущего пользователя
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *         description: Номер страницы
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20 }
 *         description: Кол-во на странице
 *       - in: query
 *         name: status
 *         schema: { type: string }
 *         description: Фильтр по статусу
 *     responses:
 *       200:
 *         description: Список уведомлений
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 notifications:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: integer }
 *                       type:
 *                         type: string
 *                         enum: [vacation_created, vacation_status_changed, vacation_substitution, vacation_substitution_removed, bug_report_new, bug_report_update, bug_report_reply, document_assigned, survey_assigned, onboarding_task, timesheet_returned, timesheet_reminder, mailing, generic]
 *                       channel: { type: string }
 *                       status: { type: string }
 *                       sent_at: { type: string, nullable: true }
 *                       created_at: { type: string }
 *                       read_at: { type: string, nullable: true }
 *                       data:
 *                         type: object
 *                         description: 'Поля зависят от type. Содержит id сущности для клика-перехода: requestId (vacation_*), reportId (bug_report_*), documentId (document_assigned), surveyId (survey_assigned), taskId (onboarding_task), departmentId и date (timesheet_returned).'
 *                         properties:
 *                           vacationDetails:
 *                             type: object
 *                             description: Данные одобренного отпуска и производственного календаря на момент создания уведомления
 *                             properties:
 *                               startDate: { type: string, format: date }
 *                               endDate: { type: string, format: date }
 *                               days: { type: integer }
 *                               workingDays: { type: integer }
 *                               nonWorkingDays: { type: array, items: { type: string, format: date } }
 *                               returnDate: { type: string, format: date, nullable: true }
 *                               vacationTypeCode: { type: string, nullable: true }
 *                               vacationTypeName: { type: string, nullable: true }
 *                           notificationCopy:
 *                             type: object
 *                             description: Сохранённое содержание по глобальному шаблону на момент создания уведомления
 *                             properties:
 *                               title: { type: string }
 *                               body: { type: string }
 *                           subject: { type: string }
 *                           message: { type: string }
 *                           requestId: { type: integer }
 *                           reportId: { type: integer }
 *                           documentId: { type: integer }
 *                           surveyId: { type: integer }
 *                           taskId: { type: integer }
 *                           departmentId: { type: integer }
 *                           organizationId: { type: integer }
 *                           date: { type: string, format: date }
 *                 total: { type: integer }
 *                 page: { type: integer }
 *                 limit: { type: integer }
 */
router.get('/my', authenticateToken, asyncHandler(async (req, res) => {
  const { page = '1', limit = '20', status } = req.query
  const offset = (Number(page) - 1) * Number(limit)

  let whereClause = 'WHERE nq.user_id = $1'
  const params = [req.user.id]

  if (status) {
    params.push(status)
    whereClause += ` AND nq.status = $${params.length}`
  }

  const result = await query(
    `SELECT nq.id, nq.type, nq.channel, nq.data, nq.status, nq.sent_at, nq.created_at, nq.read_at
     FROM notification_queue nq
     ${whereClause}
     ORDER BY nq.created_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, Number(limit), offset]
  )

  const countResult = await query(
    `SELECT COUNT(*) as total FROM notification_queue nq ${whereClause}`,
    params
  )

  res.json({
    notifications: result.rows,
    total: parseInt(countResult.rows[0].total),
    page: Number(page),
    limit: Number(limit),
  })
}))

/**
 * @swagger
 * /notifications/my/{id}/read:
 *   patch:
 *     tags: [Notifications]
 *     summary: Пометить уведомление как прочитанное
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *         description: ID уведомления
 *     responses:
 *       200:
 *         description: Уведомление прочитано
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *       404:
 *         description: Уведомление не найдено
 */
router.patch('/my/:id/read', authenticateToken, asyncHandler(async (req, res) => {
  const result = await query(
    `UPDATE notification_queue SET read_at = COALESCE(read_at, NOW()), updated_at = NOW()
     WHERE id = $1 AND user_id = $2
     RETURNING id`,
    [req.params.id, req.user.id]
  )
  if (result.rows.length === 0) {
    return res.status(404).json({ error: 'Уведомление не найдено' })
  }
  await pushUnreadCount(req.user.id)
  res.json({ success: true })
}))

/**
 * @swagger
 * /notifications/my/read-all:
 *   patch:
 *     tags: [Notifications]
 *     summary: Пометить все уведомления как прочитанные
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Все уведомления прочитаны
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 */
router.patch('/my/read-all', authenticateToken, asyncHandler(async (req, res) => {
  await query(
    `UPDATE notification_queue SET read_at = COALESCE(read_at, NOW()), updated_at = NOW()
     WHERE user_id = $1 AND read_at IS NULL`,
    [req.user.id]
  )
  await pushUnreadCount(req.user.id)
  res.json({ success: true })
}))

/**
 * @swagger
 * /notifications/my/unread-count:
 *   get:
 *     tags: [Notifications]
 *     summary: Количество непрочитанных уведомлений
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Счётчик непрочитанных
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 count: { type: integer }
 */
router.get('/my/unread-count', authenticateToken, asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT COUNT(*) as count FROM notification_queue
     WHERE user_id = $1 AND read_at IS NULL`,
    [req.user.id]
  )
  res.json({ count: parseInt(result.rows[0].count) })
}))

export default router
