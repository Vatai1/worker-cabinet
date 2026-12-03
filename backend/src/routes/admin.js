import { updateKcUserRole, deleteKcRole, updateKcUserProfile, setKcUserEnabled, resetKcUserPassword, unlockKcUser, syncKcSessionSettings } from '../config/keycloak.js'
import keycloakConfig from '../config/keycloak.js'
import express from 'express'
import bcrypt from 'bcryptjs'
import { authenticateToken, authorizeGlobalRoles } from '../middleware/auth.js'
import { asyncHandler, ValidationError, ForbiddenError, NotFoundError } from '../middleware/errors.js'
import { query, getClient } from '../config/database.js'
import { orgScopedQuery, currentOrgId } from '../lib/orgQuery.js'
import { requireRealSuperadmin, excludeTest, TEST_DEPT_NAME, TEST_USERS, TEST_USER_EMAILS, getTestDataState } from '../utils/testScope.js'
import { personName } from '../utils/personName.js'
import { syncMembershipDepartment } from '../lib/departmentMembers.js'
import { revokeAllUserSessions } from '../lib/sessionTokens.js'
import { getActiveWsCount, getPresence } from '../config/ws.js'
import { createRequire } from 'module'
import path from 'path'
import { fileURLToPath } from 'url'
import { requirePermission, invalidatePermissionCache } from '../lib/permissions.js'
import { deliveryStats, retryFailedEmails, clearEmailQueue, setEmailDeliveryPaused } from '../lib/notificationDelivery.js'
import { listEmailLog } from '../lib/notificationEmailLog.js'
import { listNotificationTemplates, mergeNotificationSample, validateNotificationTemplate } from '../config/notificationTemplates.js'
import { preloadWorkingCalendar } from '../lib/workingCalendar.js'
import { renderEmail } from '../lib/notificationEmail.js'

const require = createRequire(import.meta.url)
const pkg = require('../../package.json')

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const COMPOSE_ROOT = path.resolve(__dirname, '../../..')

const router = express.Router()

const VALID_MAPPING_ROLES = ['employee', 'manager', 'hr', 'admin']

router.use(authenticateToken)
router.use(requirePermission('admin:access'))

async function logAudit(userId, userName, action, entityType, entityId, details, ipAddress, realUserId = null) {
  try {
    let name = userName
    if (!name && userId) {
      const r = await query('SELECT first_name, last_name, middle_name FROM users WHERE id = $1', [userId])
      if (r.rows.length > 0) name = personName(r.rows[0])
    }
    await query(
      `INSERT INTO audit_log (user_id, user_name, action, entity_type, entity_id, details, ip_address, real_user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [userId, name, action, entityType, entityId, details ? JSON.stringify(details) : null, ipAddress || null, realUserId && realUserId !== userId ? realUserId : null]
    )
  } catch (err) {
    console.error('[AUDIT LOG ERROR]', err.message)
  }
}

// ===================== ROLES =====================

/**
 * @swagger
 * /admin/roles:
 *   get:
 *     tags: [Admin]
 *     summary: Получить все роли с пермишенами
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Список ролей
 */
router.get('/roles', requirePermission('admin:roles'), asyncHandler(async (req, res) => {
  const rolesResult = await query(`
    SELECT r.id, r.name, r.description, r.is_system, r.color, r.created_at,
      COALESCE(json_agg(json_build_object('id', p.id, 'code', p.code, 'name', p.name, 'module', p.module))
        FILTER (WHERE p.id IS NOT NULL), '[]') as permissions
    FROM roles r
    LEFT JOIN role_permissions rp ON r.id = rp.role_id
    LEFT JOIN permissions p ON rp.permission_id = p.id
    GROUP BY r.id ORDER BY r.is_system DESC, r.created_at ASC
  `)
  res.json(rolesResult.rows)
}))

/**
 * @swagger
 * /admin/roles:
 *   post:
 *     tags: [Admin]
 *     summary: Создать новую роль
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string }
 *               description: { type: string }
 *               color: { type: string }
 *               permissionIds: { type: array, items: { type: integer } }
 *     responses:
 *       201:
 *         description: Роль создана
 */
router.post('/roles', requirePermission('admin:roles'), asyncHandler(async (req, res) => {
  const { name, description, color, permissionIds } = req.body
  if (!name?.trim()) throw new ValidationError('Название роли обязательно')

  const existing = await query('SELECT id FROM roles WHERE name = $1', [name.trim()])
  if (existing.rows.length > 0) throw new ValidationError('Роль с таким названием уже существует')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const result = await client.query(
      `INSERT INTO roles (name, description, color) VALUES ($1, $2, $3) RETURNING *`,
      [name.trim(), description?.trim() || null, color || null]
    )
    const role = result.rows[0]

    if (permissionIds?.length) {
      const values = permissionIds.map((_, i) => `($1, $${i + 2})`).join(', ')
      await client.query(
        `INSERT INTO role_permissions (role_id, permission_id) VALUES ${values} ON CONFLICT DO NOTHING`,
        [role.id, ...permissionIds]
      )
    }

    await client.query('COMMIT')
    invalidatePermissionCache()
    await logAudit(req.user.id, personName(req.user), 'role_create', 'role', String(role.id), { name: role.name }, req.ip, req.realUser?.id ?? null)
    res.status(201).json(role)
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}))

/**
 * @swagger
 * /admin/roles/{id}:
 *   put:
 *     tags: [Admin]
 *     summary: Обновить роль и её пермишены
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string }
 *               description: { type: string }
 *               color: { type: string }
 *               permissionIds: { type: array, items: { type: integer } }
 *     responses:
 *       200:
 *         description: Роль обновлена
 */
router.put('/roles/:id', requirePermission('admin:roles'), asyncHandler(async (req, res) => {
  const { id } = req.params
  const { name, description, color, permissionIds } = req.body

  const existing = await query('SELECT * FROM roles WHERE id = $1', [id])
  if (existing.rows.length === 0) throw new NotFoundError('Роль не найдена')

  const client = await getClient()
  try {
    await client.query('BEGIN')

    const updates = []
    const values = []
    let idx = 1

    if (name !== undefined && name.trim()) {
      updates.push(`name = $${idx++}`)
      values.push(name.trim())
    }
    if (description !== undefined) {
      updates.push(`description = $${idx++}`)
      values.push(description?.trim() || null)
    }
    if (color !== undefined) {
      updates.push(`color = $${idx++}`)
      values.push(color)
    }

    if (updates.length > 0) {
      values.push(id)
      await client.query(`UPDATE roles SET ${updates.join(', ')} WHERE id = $${idx}`, values)
    }

    if (permissionIds !== undefined) {
      await client.query('DELETE FROM role_permissions WHERE role_id = $1', [id])
      if (permissionIds.length > 0) {
        const permValues = permissionIds.map((_, i) => `($1, $${i + 2})`).join(', ')
        await client.query(
          `INSERT INTO role_permissions (role_id, permission_id) VALUES ${permValues} ON CONFLICT DO NOTHING`,
          [id, ...permissionIds]
        )
      }
    }

    await client.query('COMMIT')
    invalidatePermissionCache()
    await logAudit(req.user.id, personName(req.user), 'role_update', 'role', id, { name: name || existing.rows[0].name }, req.ip, req.realUser?.id ?? null)
    res.json({ success: true })
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}))

/**
 * @swagger
 * /admin/roles/{id}:
 *   delete:
 *     tags: [Admin]
 *     summary: Удалить несистемную роль
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     responses:
 *       200:
 *         description: Роль удалена
 */
router.delete('/roles/:id', requirePermission('admin:roles'), asyncHandler(async (req, res) => {
  const { id } = req.params

  const existing = await query('SELECT * FROM roles WHERE id = $1', [id])
  if (existing.rows.length === 0) throw new NotFoundError('Роль не найдена')
  if (existing.rows[0].is_system) throw new ForbiddenError('Системную роль нельзя удалить')

  const usersWithRole = await query('SELECT COUNT(*) as cnt FROM users WHERE role = $1', [existing.rows[0].name])
  if (parseInt(usersWithRole.rows[0].cnt) > 0) {
    throw new ValidationError('Нельзя удалить роль, которая назначена пользователям')
  }

  await query('DELETE FROM roles WHERE id = $1', [id])
  invalidatePermissionCache()
  await deleteKcRole(existing.rows[0].name).catch(() => {})
  await logAudit(req.user.id, personName(req.user), 'role_delete', 'role', id, { name: existing.rows[0].name }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true })
}))

// ===================== PERMISSIONS =====================

/**
 * @swagger
 * /admin/permissions:
 *   get:
 *     tags: [Admin]
 *     summary: Получить все пермишены (сгруппированные по модулям)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Список пермишенов
 */
router.get('/permissions', requirePermission('admin:roles'), asyncHandler(async (req, res) => {
  const result = await query('SELECT id, code, name, module, description FROM permissions ORDER BY module, code')
  res.json(result.rows)
}))

// ===================== USERS =====================

/**
 * @swagger
 * /admin/users:
 *   get:
 *     tags: [Admin]
 *     summary: Получить всех пользователей с фильтрацией
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: search, in: query, schema: { type: string } }
 *       - { name: role, in: query, schema: { type: string } }
 *       - { name: department, in: query, schema: { type: string } }
 *       - { name: status, in: query, schema: { type: string } }
 *       - { name: position, in: query, schema: { type: string } }
 *       - { name: page, in: query, schema: { type: integer, default: 1 } }
 *       - { name: limit, in: query, schema: { type: integer, default: 50 } }
 *     responses:
 *       200:
 *         description: Список пользователей
 */
router.get('/users', asyncHandler(async (req, res) => {
  const { search, role, department, status, position, page = '1', limit = '50' } = req.query
  const offset = (parseInt(page) - 1) * parseInt(limit)

  const conditions = []
  const values = []
  let paramIdx = 1
  let orgJoin = ''

  if (req.org) {
    orgJoin = 'JOIN user_organizations uo ON u.id = uo.user_id'
    conditions.push(`uo.org_id = $${paramIdx} AND uo.is_active = true`)
    values.push(req.org.org_id)
    paramIdx++
  }

  if (search) {
    conditions.push(`(u.first_name ILIKE $${paramIdx} OR u.last_name ILIKE $${paramIdx} OR u.email ILIKE $${paramIdx} OR u.position ILIKE $${paramIdx})`)
    values.push(`%${search}%`)
    paramIdx++
  }
  if (role) {
    conditions.push(`u.role = $${paramIdx}`)
    values.push(role)
    paramIdx++
  }
  if (department) {
    const deptId = parseInt(department)
    if (isNaN(deptId)) throw new ValidationError('Неверный ID отдела')
    conditions.push(`u.department_id = $${paramIdx}`)
    values.push(deptId)
    paramIdx++
  }
  if (status) {
    conditions.push(`u.status = $${paramIdx}`)
    values.push(status)
    paramIdx++
  }
  if (position) {
    conditions.push(`u.position = $${paramIdx}`)
    values.push(position)
    paramIdx++
  }

  const testCond = excludeTest(req, 'u', '')
  if (testCond) conditions.push(testCond)

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const countResult = await query(`SELECT COUNT(*) as total FROM users u ${orgJoin} ${where}`, values)
  const total = parseInt(countResult.rows[0].total)

  const usersResult = await query(`
    SELECT u.id, u.email, u.first_name, u.last_name, u.middle_name, u.position,
      u.status, u.role, u.department_id, u.hire_date, u.phone, u.avatar,
      u.manager_id, u.responsibility_area, u.office, u.cabinet, u.created_at,
      d.name as department_name,
      m.first_name as manager_first_name, m.last_name as manager_last_name, m.middle_name as manager_middle_name,
      (
        SELECT string_agg(o.name, ', ')
        FROM user_organizations uo2
        JOIN organizations o ON uo2.org_id = o.id
        WHERE uo2.user_id = u.id AND uo2.is_active = true AND o.is_active = true
      ) as organizations
    FROM users u
    ${orgJoin}
    LEFT JOIN departments d ON u.department_id = d.id
    LEFT JOIN users m ON u.manager_id = m.id
    ${where}
    ORDER BY u.last_name, u.first_name
    LIMIT $${paramIdx} OFFSET $${paramIdx + 1}
  `, [...values, parseInt(limit), offset])

  res.json({ users: usersResult.rows, total, page: parseInt(page), limit: parseInt(limit) })
}))

/**
 * @swagger
 * /admin/users/{id}/role:
 *   put:
 *     tags: [Admin]
 *     summary: Изменить роль пользователя
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [role]
 *             properties:
 *               role: { type: string }
 *     responses:
 *       200:
 *         description: Роль обновлена
 */
router.put('/users/:id/role', asyncHandler(async (req, res) => {
  const { id } = req.params
  const { role } = req.body
  if (!role?.trim()) throw new ValidationError('Роль обязательна')

  const roleCheck = await query('SELECT id FROM roles WHERE name = $1', [role.trim()])
  if (roleCheck.rows.length === 0) throw new ValidationError('Роль не найдена')

  const userCheck = await query('SELECT id, role, first_name, last_name, middle_name FROM users WHERE id = $1', [id])
  if (userCheck.rows.length === 0) throw new NotFoundError('Пользователь не найден')

  const oldRole = userCheck.rows[0].role
  await query('UPDATE users SET role = $1 WHERE id = $2', [role.trim(), id])

  const guidCheck = await query('SELECT keycloak_guid FROM users WHERE id = $1', [id])
  if (guidCheck.rows[0]?.keycloak_guid) {
    await updateKcUserRole(guidCheck.rows[0].keycloak_guid, role.trim()).catch(() => {})
  }

  await logAudit(req.user.id, personName(req.user), 'user_role_change', 'user', id,
    { oldRole, newRole: role.trim(), userName: personName(userCheck.rows[0]) }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true })
}))

/**
 * @swagger
 * /admin/users/{id}/status:
 *   put:
 *     tags: [Admin]
 *     summary: Изменить статус пользователя
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [status]
 *             properties:
 *               status: { type: string, enum: [active, inactive, on_leave] }
 *     responses:
 *       200:
 *         description: Статус обновлён
 */
router.put('/users/:id/status', asyncHandler(async (req, res) => {
  const { id } = req.params
  const { status } = req.body

  const validStatuses = ['active', 'inactive', 'on_leave']
  if (!validStatuses.includes(status)) throw new ValidationError('Недопустимый статус')

  const userCheck = await query('SELECT id, status, first_name, last_name, middle_name FROM users WHERE id = $1', [id])
  if (userCheck.rows.length === 0) throw new NotFoundError('Пользователь не найден')

  const oldStatus = userCheck.rows[0].status
  await query('UPDATE users SET status = $1 WHERE id = $2', [status, id])
  if (status === 'inactive') await revokeAllUserSessions(id)

  const guidCheck = await query('SELECT keycloak_guid FROM users WHERE id = $1', [id])
  if (guidCheck.rows[0]?.keycloak_guid) {
    await setKcUserEnabled(guidCheck.rows[0].keycloak_guid, status !== 'inactive').catch(() => {})
  }

  await logAudit(req.user.id, personName(req.user), 'user_status_change', 'user', id,
    { oldStatus, newStatus: status, userName: personName(userCheck.rows[0]) }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true })
}))

/**
 * @swagger
 * /admin/users/{id}/reset-password:
 *   post:
 *     tags: [Admin]
 *     summary: Сбросить пароль пользователя
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [newPassword]
 *             properties:
 *               newPassword: { type: string }
 *     responses:
 *       200:
 *         description: Пароль сброшен
 */
router.post('/users/:id/reset-password', asyncHandler(async (req, res) => {
  const { id } = req.params
  const { newPassword } = req.body
  if (!newPassword || newPassword.length < 6) throw new ValidationError('Пароль должен быть не менее 6 символов')

  const userCheck = await query('SELECT id, first_name, last_name, middle_name FROM users WHERE id = $1', [id])
  if (userCheck.rows.length === 0) throw new NotFoundError('Пользователь не найден')

  const hash = await bcrypt.hash(newPassword, 10)
  await query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, id])

  const guidCheck = await query('SELECT keycloak_guid FROM users WHERE id = $1', [id])
  if (guidCheck.rows[0]?.keycloak_guid) {
    await resetKcUserPassword(guidCheck.rows[0].keycloak_guid, newPassword).catch(() => {})
  }

  await logAudit(req.user.id, personName(req.user), 'user_password_reset', 'user', id,
    { userName: personName(userCheck.rows[0]) }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true })
}))

/**
 * @swagger
 * /admin/users/{id}:
 *   put:
 *     tags: [Admin]
 *     summary: Полное редактирование пользователя администратором
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               first_name: { type: string }
 *               last_name: { type: string }
 *               middle_name: { type: string }
 *               email: { type: string }
 *               position: { type: string }
 *               department_id: { type: integer }
 *               phone: { type: string }
 *               manager_id: { type: integer }
 *               hire_date: { type: string, format: date }
 *     responses:
 *       200:
 *         description: Пользователь обновлён
 */
router.put('/users/:id', asyncHandler(async (req, res) => {
  const { id } = req.params
  const body = req.body

  const userCheck = await query('SELECT id FROM users WHERE id = $1', [id])
  if (userCheck.rows.length === 0) throw new NotFoundError('Пользователь не найден')

  const allowedFields = ['first_name', 'last_name', 'middle_name', 'email', 'position', 'department_id', 'phone', 'manager_id', 'hire_date', 'office', 'cabinet']
  const updates = []
  const values = []
  let idx = 1

  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      const val = typeof body[field] === 'string' ? body[field].trim() : body[field]
      if (field === 'first_name' || field === 'last_name') {
        if (!val) continue
      }
      updates.push(`${field} = $${idx++}`)
      values.push(val || null)
    }
  }

  if (updates.length === 0) throw new ValidationError('Нет полей для обновления')

  values.push(id)
  const before = body.department_id !== undefined
    ? (await query('SELECT department_id FROM users WHERE id = $1', [id])).rows[0]
    : null
  await query(`UPDATE users SET ${updates.join(', ')} WHERE id = $${idx}`, values)
  if (before) await syncMembershipDepartment(null, id, before.department_id, body.department_id || null)

  if (body.first_name || body.last_name || body.email) {
    const guidCheck = await query('SELECT keycloak_guid, first_name, last_name, email FROM users WHERE id = $1', [id])
    if (guidCheck.rows[0]?.keycloak_guid) {
      await updateKcUserProfile(guidCheck.rows[0].keycloak_guid, {
        firstName: guidCheck.rows[0].first_name,
        lastName: guidCheck.rows[0].last_name,
        email: guidCheck.rows[0].email,
      }).catch(() => {})
    }
  }

  await logAudit(req.user.id, personName(req.user), 'user_update', 'user', id, { updatedFields: updates.map(u => u.split(' = ')[0]) }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true })
}))

// ===================== SETTINGS =====================

/**
 * @swagger
 * /admin/settings:
 *   get:
 *     tags: [Admin]
 *     summary: Получить системные настройки
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Системные настройки
 */
const INTERNAL_SETTING_KEYS = ['permissions_matrix_version', 'notification_delivery_version', 'vacation_type_rules_version', 'timesheet_codes_v2']

router.get('/settings', requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  const result = await query(
    'SELECT key, value, description, updated_at FROM system_settings WHERE NOT (key = ANY($1)) ORDER BY key',
    [INTERNAL_SETTING_KEYS]
  )
  res.json(result.rows)
}))

/**
 * @swagger
 * /admin/settings:
 *   put:
 *     tags: [Admin]
 *     summary: Обновить системные настройки (общие для всех учреждений, только суперадмин; служебные версии миграций изменить нельзя)
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               settings:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     key: { type: string }
 *                     value: { type: string }
 *     responses:
 *       200:
 *         description: Настройки обновлены
 */
router.put('/settings', requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  const { settings } = req.body
  if (!Array.isArray(settings)) throw new ValidationError('Ожидается массив настроек')
  if (req.user.role !== 'superadmin') throw new ForbiddenError('Системные настройки общие для всех учреждений — их меняет суперадминистратор')

  const valid = settings.filter(s => typeof s?.key === 'string' && s.key.trim() && s.value !== undefined)
  if (valid.some(s => s.key === 'timesheet_reminder_time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.value)))) throw new ValidationError('Время напоминания о табеле должно быть в формате ЧЧ:ММ')
  if (valid.some(s => ['timesheet_reminder_enabled', 'timesheet_auto_create'].includes(s.key) && !['true', 'false'].includes(String(s.value)))) throw new ValidationError('Некорректное значение переключателя табеля')
  if (valid.some(s => INTERNAL_SETTING_KEYS.includes(s.key))) throw new ValidationError('Служебные настройки изменять нельзя')
  if (valid.length > 0) {
    const placeholders = []
    const params = []
    valid.forEach((s, i) => {
      placeholders.push(`($${i * 2 + 1}, $${i * 2 + 2}, NOW())`)
      params.push(s.key.trim().slice(0, 100), String(s.value))
    })
    await query(
      `INSERT INTO system_settings (key, value, updated_at) VALUES ${placeholders.join(', ')}
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      params
    )
  }

  await logAudit(req.user.id, personName(req.user), 'settings_update', 'system', null, { count: settings.length }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true })
}))

// ===================== AUDIT LOG =====================

/**
 * @swagger
 * /admin/audit-log:
 *   get:
 *     tags: [Admin]
 *     summary: Получить лог аудита с фильтрацией
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: action, in: query, schema: { type: string } }
 *       - { name: userId, in: query, schema: { type: integer } }
 *       - { name: entityType, in: query, schema: { type: string } }
 *       - { name: dateFrom, in: query, schema: { type: string, format: date } }
 *       - { name: dateTo, in: query, schema: { type: string, format: date } }
 *       - { name: page, in: query, schema: { type: integer, default: 1 } }
 *       - { name: limit, in: query, schema: { type: integer, default: 50 } }
 *     responses:
 *       200:
 *         description: Лог аудита
 */
router.get('/audit-log', requirePermission('admin:audit'), asyncHandler(async (req, res) => {
  const { action, userId, entityType, dateFrom, dateTo, page = '1', limit = '50' } = req.query
  const offset = (parseInt(page) - 1) * parseInt(limit)

  const conditions = []
  const values = []
  let paramIdx = 1

  if (req.org) {
    conditions.push(`a.user_id IN (SELECT user_id FROM user_organizations WHERE org_id = $${paramIdx} AND is_active = true)`)
    values.push(req.org.org_id)
    paramIdx++
  }

  if (action) {
    conditions.push(`a.action = $${paramIdx}`)
    values.push(action)
    paramIdx++
  }
  if (userId) {
    conditions.push(`a.user_id = $${paramIdx}`)
    values.push(parseInt(userId))
    paramIdx++
  }
  if (entityType) {
    conditions.push(`a.entity_type = $${paramIdx}`)
    values.push(entityType)
    paramIdx++
  }
  if (dateFrom) {
    conditions.push(`a.created_at >= $${paramIdx}`)
    values.push(dateFrom)
    paramIdx++
  }
  if (dateTo) {
    conditions.push(`a.created_at <= $${paramIdx}::timestamp + interval '1 day'`)
    values.push(dateTo)
    paramIdx++
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const countResult = await query(`SELECT COUNT(*) as total FROM audit_log a ${where}`, values)
  const total = parseInt(countResult.rows[0].total)

  const result = await query(`
    SELECT a.id, a.user_id, a.user_name, a.action, a.entity_type, a.entity_id,
      a.details, a.ip_address, a.created_at, a.real_user_id,
      ru.email AS real_user_email,
      NULLIF(TRIM(COALESCE(ru.last_name, '') || ' ' || COALESCE(ru.first_name, '') || COALESCE(' ' || NULLIF(ru.middle_name, ''), '')), '') AS real_user_name
    FROM audit_log a
    LEFT JOIN users ru ON a.real_user_id = ru.id
    ${where}
    ORDER BY a.created_at DESC
    LIMIT $${paramIdx} OFFSET $${paramIdx + 1}
  `, [...values, parseInt(limit), offset])

  res.json({ logs: result.rows, total, page: parseInt(page), limit: parseInt(limit) })
}))

// ===================== STATS =====================

/**
 * @swagger
 * /admin/stats:
 *   get:
 *     tags: [Admin]
 *     summary: Статистика для дашборда админ-панели
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Статистика
 */
router.get('/stats', asyncHandler(async (req, res) => {
  const uTest = excludeTest(req, 'u')
  const uTestPlain = excludeTest(req, 'users')
  const dTest = excludeTest(req, 'departments', 'AND')
  const deptCount = orgScopedQuery(`SELECT COUNT(*) as count FROM departments WHERE 1=1 ${dTest}`, [], req)
  const orgUsersQuery = req.org
    ? query(`SELECT COUNT(*) as count FROM users u JOIN user_organizations uo ON u.id = uo.user_id WHERE uo.org_id = $1 AND uo.is_active = true ${uTest}`, [req.org.org_id])
    : query(`SELECT COUNT(*) as count FROM users WHERE 1=1 ${uTestPlain}`)
  const orgActiveUsersQuery = req.org
    ? query(`SELECT COUNT(*) as count FROM users u JOIN user_organizations uo ON u.id = uo.user_id WHERE uo.org_id = $1 AND uo.is_active = true AND u.status = 'active' ${uTest}`, [req.org.org_id])
    : query(`SELECT COUNT(*) as count FROM users WHERE status = 'active' ${uTestPlain}`)
  const [users, roles, departments, auditToday, activeUsers] = await Promise.all([
    orgUsersQuery,
    query('SELECT COUNT(*) as count FROM roles'),
    query(deptCount.text, deptCount.values),
    query(`SELECT COUNT(*) as count FROM audit_log WHERE created_at >= CURRENT_DATE`),
    orgActiveUsersQuery,
  ])

  const roleDistribution = await query(`
    SELECT role, COUNT(*) as count FROM users WHERE 1=1 ${uTestPlain} GROUP BY role ORDER BY count DESC
  `)

  res.json({
    totalUsers: parseInt(users.rows[0].count),
    activeUsers: parseInt(activeUsers.rows[0].count),
    totalRoles: parseInt(roles.rows[0].count),
    totalDepartments: parseInt(departments.rows[0].count),
    auditToday: parseInt(auditToday.rows[0].count),
    roleDistribution: roleDistribution.rows,
  })
}))

// ===================== BULK ACTIONS =====================

/**
 * @swagger
 * /admin/users/bulk-status:
 *   put:
 *     tags: [Admin]
 *     summary: Массовое изменение статуса пользователей
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userIds, status]
 *             properties:
 *               userIds: { type: array, items: { type: integer } }
 *               status: { type: string, enum: [active, inactive, on_leave] }
 *     responses:
 *       200:
 *         description: Статусы обновлены
 */
router.put('/users/bulk-status', asyncHandler(async (req, res) => {
  const { userIds, status } = req.body
  if (!Array.isArray(userIds) || userIds.length === 0) throw new ValidationError('Выберите хотя бы одного пользователя')
  if (!['active', 'inactive', 'on_leave'].includes(status)) throw new ValidationError('Недопустимый статус')

  const result = await query(
    `UPDATE users SET status = $1 WHERE id = ANY($2)`,
    [status, userIds]
  )
  if (status === 'inactive') {
    for (const userId of userIds) await revokeAllUserSessions(userId)
  }

  if (result.rowCount > 0) {
    const guids = await query('SELECT keycloak_guid FROM users WHERE id = ANY($1) AND keycloak_guid IS NOT NULL', [userIds])
    for (const row of guids.rows) {
      await setKcUserEnabled(row.keycloak_guid, status !== 'inactive').catch(() => {})
    }
  }

  await logAudit(req.user.id, personName(req.user), 'bulk_status_change', 'user', null,
    { count: result.rowCount, status }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true, updated: result.rowCount })
}))

/**
 * @swagger
 * /admin/users/bulk-role:
 *   put:
 *     tags: [Admin]
 *     summary: Массовое изменение роли пользователей
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userIds, role]
 *             properties:
 *               userIds: { type: array, items: { type: integer } }
 *               role: { type: string }
 *     responses:
 *       200:
 *         description: Роли обновлены
 */
router.put('/users/bulk-role', asyncHandler(async (req, res) => {
  const { userIds, role } = req.body
  if (!Array.isArray(userIds) || userIds.length === 0) throw new ValidationError('Выберите хотя бы одного пользователя')
  if (!role?.trim()) throw new ValidationError('Роль обязательна')

  const roleCheck = await query('SELECT id FROM roles WHERE name = $1', [role.trim()])
  if (roleCheck.rows.length === 0) throw new ValidationError('Роль не найдена')

  const result = await query(
    `UPDATE users SET role = $1 WHERE id = ANY($2)`,
    [role.trim(), userIds]
  )

  if (result.rowCount > 0) {
    const guids = await query('SELECT keycloak_guid FROM users WHERE id = ANY($1) AND keycloak_guid IS NOT NULL', [userIds])
    for (const row of guids.rows) {
      await updateKcUserRole(row.keycloak_guid, role.trim()).catch(() => {})
    }
  }

  await logAudit(req.user.id, personName(req.user), 'bulk_role_change', 'user', null,
    { count: result.rowCount, role: role.trim() }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true, updated: result.rowCount })
}))

/**
 * @swagger
 * /admin/users/export:
 *   get:
 *     tags: [Admin]
 *     summary: Экспорт пользователей в CSV
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: CSV файл
 */
router.get('/users/export', asyncHandler(async (req, res) => {
  const result = await query(`
    SELECT u.id, u.email, u.first_name, u.last_name, u.middle_name, u.position,
      u.status, u.role, u.phone, u.hire_date, u.responsibility_area,
      d.name as department
    FROM users u
    LEFT JOIN departments d ON u.department_id = d.id
    ORDER BY u.last_name, u.first_name
  `)

  const sep = ';'
  const header = ['ID', 'Email', 'Фамилия', 'Имя', 'Отчество', 'Должность', 'Статус', 'Роль', 'Телефон', 'Дата найма', 'Зона ответственности', 'Отдел'].join(sep)
  const rows = result.rows.map(r =>
    [r.id, r.email, r.last_name, r.first_name, r.middle_name || '', r.position, r.status, r.role, r.phone || '', r.hire_date || '', r.responsibility_area || '', r.department || ''].join(sep)
  )

  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', 'attachment; filename=users_export.csv')
  res.send('\uFEFF' + header + '\n' + rows.join('\n'))
}))

// ===================== SYSTEM HEALTH =====================

/**
 * @swagger
 * /admin/notifications/stats:
 *   get:
 *     tags: [Admin]
 *     summary: Состояние доставки уведомлений
 *     description: 'email_pending — письма в очереди, email_failed — окончательно не доставленные, email_sent_24h — отправлено за сутки, push_pending — push в очереди, oldest_pending_seconds — возраст самого старого письма в очереди, mail_configured — задан ли SMTP, email_paused — рассылка писем остановлена для всех учреждений'
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Статистика }
 * /admin/notifications/retry-failed:
 *   post:
 *     tags: [Admin]
 *     summary: Повторить отправку недоставленных писем
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: '{ retried }' }
 */
router.get('/notifications/stats', requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  res.json(await deliveryStats())
}))

router.post('/notifications/retry-failed', requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  res.json({ retried: await retryFailedEmails() })
}))

/**
 * @swagger
 * /admin/notifications/clear-email-queue:
 *   post:
 *     tags: [Admin]
 *     summary: Отменить ожидающие и неудавшиеся отправки писем во всех организациях
 *     description: Уведомления в кабинете и push сохраняются. Письма в обработке продолжают отправляться.
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Количество отменённых отправок
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 cancelled: { type: integer }
 *       401: { description: Требуется авторизация }
 *       403: { description: Требуется доступ к административным настройкам }
 */
router.post('/notifications/clear-email-queue', requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  res.json({ cancelled: await clearEmailQueue() })
}))

/**
 * @swagger
 * /admin/notifications/email-delivery:
 *   patch:
 *     tags: [Admin]
 *     summary: Остановить или начать рассылку писем во всех учреждениях
 *     description: 'Только суперадминистратор. paused=true сохраняет письма в очереди; paused=false возобновляет отправку. Текущее письмо может завершить отправку. Уведомления в кабинете и push продолжают работать. Состояние хранится в PostgreSQL.'
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [paused]
 *             properties:
 *               paused: { type: boolean }
 *     responses:
 *       200:
 *         description: Состояние рассылки сохранено
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 email_paused: { type: boolean }
 *       400: { description: Требуется логическое значение paused }
 *       401: { description: Требуется авторизация }
 *       403: { description: Требуется роль суперадминистратора }
 *       404: { description: Модуль уведомлений не найден }
 * /admin/notifications/emails:
 *   get:
 *     tags: [Admin]
 *     summary: Журнал писем всех учреждений
 *     description: 'Только суперадминистратор. Одна строка на письмо с текущим статусом, последней попыткой и ошибкой. Для новых попыток сохраняются фактический адрес, тема и идентификатор SMTP. Для старых писем без сохранённого адреса используется текущая почта сотрудника.'
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: page, in: query, schema: { type: integer, minimum: 1, default: 1 } }
 *       - { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 20 } }
 *       - { name: status, in: query, schema: { type: string, enum: [pending, processing, sent, failed, cancelled] } }
 *       - { name: search, in: query, description: Поиск по получателю и сохранённой теме письма, schema: { type: string, maxLength: 200 } }
 *     responses:
 *       200:
 *         description: Страница журнала писем
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 total: { type: integer }
 *                 page: { type: integer }
 *                 limit: { type: integer }
 *                 emails:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: integer }
 *                       type: { type: string }
 *                       recipient: { type: string, nullable: true }
 *                       recipient_name: { type: string }
 *                       subject: { type: string }
 *                       status: { type: string, enum: [pending, processing, sent, failed, cancelled] }
 *                       attempts: { type: integer }
 *                       error: { type: string, nullable: true }
 *                       created_at: { type: string, format: date-time }
 *                       sent_at: { type: string, format: date-time, nullable: true }
 *                       next_attempt_at: { type: string, format: date-time, nullable: true }
 *                       email_last_attempt_at: { type: string, format: date-time, nullable: true }
 *                       email_message_id: { type: string, nullable: true }
 *       400: { description: Некорректные фильтры или параметры страницы }
 *       401: { description: Требуется авторизация }
 *       403: { description: Требуется роль суперадминистратора }
 */
router.patch('/notifications/email-delivery', authorizeGlobalRoles('superadmin'), requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  if (typeof req.body?.paused !== 'boolean') throw new ValidationError('Укажите логическое значение paused')
  const state = await setEmailDeliveryPaused(req.body.paused)
  await logAudit(req.user.id, personName(req.user), req.body.paused ? 'email_delivery_pause' : 'email_delivery_resume', 'module', 'notifications', state, req.ip, req.realUser?.id ?? null)
  res.json(state)
}))

router.get('/notifications/emails', authorizeGlobalRoles('superadmin'), requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  res.json(await listEmailLog(req.query))
}))

/**
 * @swagger
 * /admin/health:
 *   get:
 *     tags: [Admin]
 *     summary: Состояние системы
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: 'Метрики системы: version, counters { users, enabledModules, activeWs, errorsLast24h }, database (без connections/tables), server'
 */
router.get('/health', asyncHandler(async (req, res) => {
  const dbVersion = await query('SELECT version() as v')
  const dbSize = await query("SELECT pg_database_size(current_database()) as size")

  const usersCount = req.org
    ? await query('SELECT COUNT(*) as c FROM users u JOIN user_organizations uo ON u.id = uo.user_id WHERE uo.org_id = $1 AND uo.is_active = true', [req.org.org_id])
    : await query('SELECT COUNT(*) as c FROM users')
  const modulesCountQuery = orgScopedQuery("SELECT COUNT(*) as c FROM modules WHERE is_enabled = true", [], req)
  const modulesCount = await query(modulesCountQuery.text, modulesCountQuery.values)
  const errorsCount = await query("SELECT COUNT(*) as c FROM error_log WHERE created_at >= NOW() - INTERVAL '24 hours'")

  const uptime = process.uptime()
  const memUsage = process.memoryUsage()

  res.json({
    version: pkg.version,
    counters: {
      users: parseInt(usersCount.rows[0]?.c || 0),
      enabledModules: parseInt(modulesCount.rows[0]?.c || 0),
      activeWs: getActiveWsCount(),
      errorsLast24h: parseInt(errorsCount.rows[0]?.c || 0),
    },
    database: {
      version: dbVersion.rows[0]?.v?.split(' ').slice(0, 2).join(' ') || 'unknown',
      size: dbSize.rows[0]?.size || 0,
      sizeFormatted: formatBytes(dbSize.rows[0]?.size || 0),
    },
    server: {
      uptime: Math.floor(uptime),
      uptimeFormatted: formatUptime(uptime),
      memory: {
        rss: formatBytes(memUsage.rss),
        heapUsed: formatBytes(memUsage.heapUsed),
        heapTotal: formatBytes(memUsage.heapTotal),
        rssBytes: memUsage.rss,
        heapUsedBytes: memUsage.heapUsed,
      },
      nodeVersion: process.version,
      platform: process.platform,
      cpuUsage: process.cpuUsage(),
    },
    environment: process.env.NODE_ENV || 'development',
  })
}))

function formatBytes(bytes) {
  if (!bytes) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
}

function formatUptime(seconds) {
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const parts = []
  if (d > 0) parts.push(`${d} дн.`)
  if (h > 0) parts.push(`${h} ч.`)
  parts.push(`${m} мин.`)
  return parts.join(' ')
}

// ===================== ERROR LOGS =====================

/**
 * @swagger
 * /admin/error-log:
 *   get:
 *     tags: [Admin]
 *     summary: Лог ошибок системы
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: page, in: query, schema: { type: integer, default: 1 } }
 *       - { name: limit, in: query, schema: { type: integer, default: 50 } }
 *     responses:
 *       200:
 *         description: 'Лог ошибок (включает поле module — модуль из пути запроса)'
 */
router.get('/error-log', requirePermission('admin:errors'), asyncHandler(async (req, res) => {
  const { page = '1', limit = '50' } = req.query
  const offset = (parseInt(page) - 1) * parseInt(limit)

  const countResult = await query(`SELECT COUNT(*) as total FROM error_log`)
  const total = parseInt(countResult.rows[0].total)

  const result = await query(`
    SELECT id, message, stack, path, method, status_code, user_id, user_email, ip, module, actions, created_at
    FROM error_log
    ORDER BY created_at DESC
    LIMIT $1 OFFSET $2
  `, [parseInt(limit), offset])

  res.json({ errors: result.rows, total, page: parseInt(page), limit: parseInt(limit) })
}))

/**
 * @swagger
 * /admin/online:
 *   get:
 *     tags: [Admin]
 *     summary: Кто сейчас на сайте
 *     description: 'Сотрудники текущей организации (в глобальном режиме — все) со статусом online (активность за последние 5 минут), away (вкладка открыта, активности нет) или offline; since — с какого времени открыта вкладка, lastSeenAt — последний визит. Порядок: online, away, offline по свежести визита.'
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: '{ users: [{ id, name, position, department, avatar, status, since, lastSeenAt }] }'
 */
router.get('/online', requirePermission('admin:online'), asyncHandler(async (req, res) => {
  const values = req.org ? [req.org.org_id] : []
  const orgJoin = req.org ? 'JOIN user_organizations uo ON uo.user_id = u.id AND uo.org_id = $1 AND uo.is_active = true' : ''
  const result = await query(
    `SELECT u.id, u.first_name, u.last_name, u.middle_name, u.position, u.avatar, u.last_seen_at, d.name AS department
     FROM users u ${orgJoin}
     LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.status <> 'inactive' ${excludeTest(req, 'u')}`,
    values
  )
  const presence = getPresence()
  const rank = { online: 0, away: 1, offline: 2 }
  const users = result.rows.map((u) => {
    const p = presence.get(u.id)
    return {
      id: u.id,
      name: personName(u),
      position: u.position,
      department: u.department,
      avatar: u.avatar,
      status: p?.status ?? 'offline',
      since: p?.since ?? null,
      lastSeenAt: p?.lastActivityAt ?? u.last_seen_at,
    }
  })
  users.sort((a, b) => rank[a.status] - rank[b.status] || String(b.lastSeenAt ?? '').localeCompare(String(a.lastSeenAt ?? '')))
  res.json({ users })
}))

// ===================== SECURITY =====================

/**
 * @swagger
 * /admin/security/failed-logins:
 *   get:
 *     tags: [Admin]
 *     summary: Неудачные попытки входа
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: days, in: query, schema: { type: integer, default: 30 } }
 *     responses:
 *       200:
 *         description: Список неудачных попыток
 */
router.get('/security/failed-logins', asyncHandler(async (req, res) => {
  const days = Math.min(parseInt(req.query.days) || 30, 365)

  const attempts = await query(`
    SELECT id, email, ip_address, created_at
    FROM failed_login_attempts
    WHERE created_at >= CURRENT_DATE - ($1 || ' days')::interval
    ORDER BY created_at DESC
    LIMIT 200
  `, [days])

  const byIp = await query(`
    SELECT ip_address, COUNT(*) as count, MAX(created_at) as last_attempt
    FROM failed_login_attempts
    WHERE created_at >= CURRENT_DATE - ($1 || ' days')::interval
    GROUP BY ip_address
    ORDER BY count DESC
    LIMIT 20
  `, [days])

  const byEmail = await query(`
    SELECT email, COUNT(*) as count, MAX(created_at) as last_attempt
    FROM failed_login_attempts
    WHERE created_at >= CURRENT_DATE - ($1 || ' days')::interval
    GROUP BY email
    ORDER BY count DESC
    LIMIT 20
  `, [days])

  res.json({ attempts: attempts.rows, byIp: byIp.rows, byEmail: byEmail.rows })
}))

/**
 * @swagger
 * /admin/security/locked-accounts:
 *   get:
 *     tags: [Admin]
 *     summary: Заблокированные аккаунты
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Список заблокированных
 */
router.get('/security/locked-accounts', asyncHandler(async (req, res) => {
  const result = await query(`
    SELECT u.id, u.email, u.first_name, u.last_name, u.middle_name, u.locked_until, u.failed_login_count,
      d.name as department
    FROM users u
    LEFT JOIN departments d ON u.department_id = d.id
    WHERE u.locked_until IS NOT NULL AND u.locked_until > NOW()
    ORDER BY u.locked_until DESC
  `)
  res.json(result.rows)
}))

/**
 * @swagger
 * /admin/security/session-stats:
 *   get:
 *     tags: [Admin]
 *     summary: Статистика входов (сессии)
 *     description: 'Онлайн сейчас, входы по дням, входы по организациям (основная организация пользователя) — на основе user_sessions'
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: days, in: query, schema: { type: integer, default: 30 } }
 *     responses:
 *       200:
 *         description: Статистика входов
 */
router.get('/security/session-stats', asyncHandler(async (req, res) => {
  const days = Math.min(parseInt(req.query.days) || 30, 365)

  const online = await query(`
    SELECT COUNT(DISTINCT user_id)::int AS count
    FROM user_sessions
    WHERE revoked_at IS NULL AND expires_at > NOW() AND last_used_at > NOW() - INTERVAL '15 minutes'
  `)

  const daily = await query(`
    SELECT date_trunc('day', created_at)::date AS date,
      COUNT(*)::int AS logins,
      COUNT(DISTINCT user_id)::int AS unique_users
    FROM user_sessions
    WHERE created_at >= CURRENT_DATE - ($1 || ' days')::interval
    GROUP BY date
    ORDER BY date DESC
  `, [days])

  const byOrganization = await query(`
    SELECT COALESCE(o.id, 0) AS organization_id, COALESCE(o.name, 'Без организации') AS organization_name,
      COUNT(*)::int AS logins,
      COUNT(DISTINCT s.user_id)::int AS unique_users
    FROM user_sessions s
    LEFT JOIN LATERAL (
      SELECT org_id FROM user_organizations
      WHERE user_id = s.user_id AND is_active
      ORDER BY is_primary DESC NULLS LAST, org_id
      LIMIT 1
    ) uo ON true
    LEFT JOIN organizations o ON o.id = uo.org_id
    WHERE s.created_at >= CURRENT_DATE - ($1 || ' days')::interval
    GROUP BY o.id, o.name
    ORDER BY logins DESC
  `, [days])

  const byMethod = await query(`
    SELECT login_method, COUNT(*)::int AS logins
    FROM user_sessions
    WHERE created_at >= CURRENT_DATE - ($1 || ' days')::interval
    GROUP BY login_method
  `, [days])

  res.json({
    onlineNow: online.rows[0].count,
    daily: daily.rows,
    byOrganization: byOrganization.rows,
    byMethod: byMethod.rows,
  })
}))

/**
 * @swagger
 * /admin/users/{id}/unlock:
 *   post:
 *     tags: [Admin]
 *     summary: Разблокировать аккаунт
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     responses:
 *       200:
 *         description: Аккаунт разблокирован
 */
router.post('/users/:id/unlock', asyncHandler(async (req, res) => {
  const { id } = req.params
  await query('UPDATE users SET locked_until = NULL, failed_login_count = 0 WHERE id = $1', [id])

  const guidCheck = await query('SELECT keycloak_guid FROM users WHERE id = $1', [id])
  if (guidCheck.rows[0]?.keycloak_guid) {
    await unlockKcUser(guidCheck.rows[0].keycloak_guid).catch(() => {})
  }

  await logAudit(req.user.id, personName(req.user), 'account_unlock', 'user', id, {}, req.ip, req.realUser?.id ?? null)
  res.json({ success: true })
}))

// ===================== REPORTS =====================

/**
 * @swagger
 * /admin/reports/turnover:
 *   get:
 *     tags: [Admin]
 *     summary: Отчёт по текучести кадров
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: year, in: query, schema: { type: integer } }
 *       - { name: format, in: query, schema: { type: string, enum: [json, csv] } }
 *     responses:
 *       200:
 *         description: Отчёт по текучести
 */
router.get('/reports/turnover', asyncHandler(async (req, res) => {
  const year = parseInt(req.query.year) || new Date().getFullYear()
  const { format } = req.query
  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`

  const [startCount, hired, fired] = await Promise.all([
    query(`SELECT COUNT(*) as cnt FROM users WHERE hire_date < $1 OR ($1 IS NULL)`, [yearStart]),
    query(`SELECT COUNT(*) as cnt, DATE_TRUNC('month', hire_date) as month FROM users WHERE hire_date BETWEEN $1 AND $2 GROUP BY month ORDER BY month`, [yearStart, yearEnd]),
    query(`SELECT COUNT(*) as cnt FROM users WHERE status = 'inactive' AND updated_at BETWEEN $1 AND $2`, [yearStart, yearEnd]),
  ])

  const avgHeadcount = parseInt(startCount.rows[0].cnt)
  const totalHired = hired.rows.reduce((sum, r) => sum + parseInt(r.cnt), 0)
  const totalFired = parseInt(fired.rows[0].cnt)
  const turnoverRate = avgHeadcount > 0 ? ((totalFired + totalHired) / 2 / avgHeadcount * 100).toFixed(1) : '0'

  const monthly = hired.rows.map(r => ({
    month: r.month,
    hired: parseInt(r.cnt),
  }))

  const byDept = await query(`
    SELECT d.name as department,
      COUNT(CASE WHEN u.hire_date BETWEEN $1 AND $2 THEN 1 END) as hired,
      COUNT(CASE WHEN u.status = 'inactive' AND u.updated_at BETWEEN $1 AND $2 THEN 1 END) as fired,
      COUNT(CASE WHEN u.status = 'active' THEN 1 END) as active
    FROM users u
    LEFT JOIN departments d ON u.department_id = d.id
    GROUP BY d.name
    ORDER BY d.name
  `, [yearStart, yearEnd])

  const result = {
    year,
    avgHeadcount,
    totalHired,
    totalFired,
    turnoverRate,
    monthly,
    byDepartment: byDept.rows.map(r => ({
      department: r.department || 'Без отдела',
      hired: parseInt(r.hired),
      fired: parseInt(r.fired),
      active: parseInt(r.active),
    })),
  }

  if (format === 'csv') {
    const sep = ';'
    const header = ['Отдел', 'Нанято', 'Уволено', 'Активных'].join(sep)
    const rows = result.byDepartment.map(r =>
      [r.department, r.hired, r.fired, r.active].join(sep)
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename=turnover_report_${year}.csv`)
    return res.send('\uFEFF' + header + '\n' + rows.join('\n'))
  }

  res.json(result)
}))

/**
 * @swagger
 * /admin/reports/tenure-age:
 *   get:
 *     tags: [Admin]
 *     summary: Отчёт по стажу и возрасту
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: format, in: query, schema: { type: string, enum: [json, csv] } }
 *     responses:
 *       200:
 *         description: Отчёт по стажу и возрасту
 */
router.get('/reports/tenure-age', asyncHandler(async (req, res) => {
  const { format } = req.query

  const tenure = await query(`
    SELECT
      CASE
        WHEN hire_date IS NULL THEN 'Не указан'
        WHEN CURRENT_DATE - hire_date < 365 THEN 'Менее 1 года'
        WHEN CURRENT_DATE - hire_date < 730 THEN '1-2 года'
        WHEN CURRENT_DATE - hire_date < 1095 THEN '2-3 года'
        WHEN CURRENT_DATE - hire_date < 1825 THEN '3-5 лет'
        WHEN CURRENT_DATE - hire_date < 3650 THEN '5-10 лет'
        ELSE 'Более 10 лет'
      END as tenure_group,
      COUNT(*) as count
    FROM users WHERE status = 'active'
    GROUP BY tenure_group ORDER BY MIN(hire_date) DESC
  `)

  const avgTenure = await query(`
    SELECT AVG(EXTRACT(YEAR FROM age(CURRENT_DATE, hire_date))) as avg_years,
           MIN(hire_date) as earliest_hire
    FROM users WHERE status = 'active' AND hire_date IS NOT NULL
  `)

  const byDept = await query(`
    SELECT d.name as department,
      COUNT(*) as count,
      AVG(EXTRACT(YEAR FROM age(CURRENT_DATE, u.hire_date)))::numeric(10,1) as avg_years
    FROM users u
    LEFT JOIN departments d ON u.department_id = d.id
    WHERE u.status = 'active' AND u.hire_date IS NOT NULL
    GROUP BY d.name ORDER BY avg_years DESC
  `)

  const result = {
    tenureDistribution: tenure.rows.map(r => ({ group: r.tenure_group, count: parseInt(r.count) })),
    avgTenureYears: avgTenure.rows[0]?.avg_years ? parseFloat(avgTenure.rows[0].avg_years).toFixed(1) : '0',
    earliestHire: avgTenure.rows[0]?.earliest_hire || null,
    byDepartment: byDept.rows.map(r => ({
      department: r.department || 'Без отдела',
      count: parseInt(r.count),
      avgYears: parseFloat(r.avg_years) || 0,
    })),
  }

  if (format === 'csv') {
    const sep = ';'
    const header = ['Группа стажа', 'Количество'].join(sep)
    const rows = result.tenureDistribution.map(r => [r.group, r.count].join(sep))
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename=tenure_report.csv')
    return res.send('\uFEFF' + header + '\n' + rows.join('\n'))
  }

  res.json(result)
}))

/**
 * @swagger
 * /admin/reports/unused-vacations:
 *   get:
 *     tags: [Admin]
 *     summary: Отчёт по неиспользованным отпускам
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: year, in: query, schema: { type: integer } }
 *       - { name: format, in: query, schema: { type: string, enum: [json, csv] } }
 *     responses:
 *       200:
 *         description: Неиспользованные отпуска
 */
router.get('/reports/unused-vacations', asyncHandler(async (req, res) => {
  const year = parseInt(req.query.year) || new Date().getFullYear()
  const { format } = req.query

  const result = await query(`
    SELECT u.id, u.first_name, u.last_name, u.middle_name, u.position, d.name as department,
      COALESCE(vb.total_days, 28) as total_days,
      COALESCE(vb.used_days, 0) as used_days,
      COALESCE(vb.available_days, 28) as available_days,
      COALESCE(vb.reserved_days, 0) as reserved_days
    FROM users u
    LEFT JOIN departments d ON u.department_id = d.id
    LEFT JOIN vacation_balances vb ON vb.user_id = u.id AND vb.year = $1
    WHERE u.status = 'active'
      AND COALESCE(vb.available_days, 28) > 0
    ORDER BY vb.available_days DESC NULLS LAST, u.last_name
  `, [year])

  const totalUnused = result.rows.reduce((sum, r) => sum + parseInt(r.available_days), 0)
  const employeesWithUnused = result.rows.length

  if (format === 'csv') {
    const sep = ';'
    const header = ['Фамилия', 'Имя', 'Отчество', 'Должность', 'Отдел', 'Всего дней', 'Использовано', 'Доступно', 'Зарезервировано'].join(sep)
    const rows = result.rows.map(r =>
      [r.last_name, r.first_name, r.middle_name || '', r.position, r.department || '', r.total_days, r.used_days, r.available_days, r.reserved_days].join(sep)
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename=unused_vacations_${year}.csv`)
    return res.send('\uFEFF' + header + '\n' + rows.join('\n'))
  }

  res.json({ year, totalUnused, employeesWithUnused, employees: result.rows })
}))

/**
 * @swagger
 * /admin/reports/project-load:
 *   get:
 *     tags: [Admin]
 *     summary: Отчёт по загрузке по проектам
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: format, in: query, schema: { type: string, enum: [json, csv] } }
 *     responses:
 *       200:
 *         description: Загрузка по проектам
 */
router.get('/reports/project-load', asyncHandler(async (req, res) => {
  const { format } = req.query
  const orgId = currentOrgId(req)
  const orgClause = orgId ? 'WHERE cp.organization_id = $1' : ''
  const orgParams = orgId ? [orgId] : []

  const projects = await query(`
    SELECT cp.id, cp.name, cp.status,
      COUNT(cpm.id) as member_count,
      COALESCE(json_agg(json_build_object('id', u.id, 'name', u.last_name || ' ' || u.first_name || COALESCE(' ' || NULLIF(u.middle_name, ''), ''), 'role', cpm.role))
        FILTER (WHERE u.id IS NOT NULL), '[]') as members
    FROM company_projects cp
    LEFT JOIN company_project_members cpm ON cpm.project_id = cp.id
    LEFT JOIN users u ON cpm.user_id = u.id AND u.status = 'active'
    ${orgClause}
    GROUP BY cp.id
    ORDER BY member_count DESC, cp.name
  `, orgParams)

  const summary = await query(`
    SELECT COUNT(DISTINCT cp.id) as total_projects,
      COUNT(DISTINCT CASE WHEN cp.status = 'active' THEN cp.id END) as active_projects,
      COUNT(DISTINCT cpm.user_id) as total_assigned,
      COUNT(DISTINCT CASE WHEN cp.status = 'active' THEN cpm.user_id END) as active_assigned
    FROM company_projects cp
    LEFT JOIN company_project_members cpm ON cpm.project_id = cp.id
    LEFT JOIN users u ON cpm.user_id = u.id AND u.status = 'active'
    ${orgClause}
  `, orgParams)

  const result = {
    summary: {
      totalProjects: parseInt(summary.rows[0]?.total_projects || '0'),
      activeProjects: parseInt(summary.rows[0]?.active_projects || '0'),
      totalAssigned: parseInt(summary.rows[0]?.total_assigned || '0'),
      activeAssigned: parseInt(summary.rows[0]?.active_assigned || '0'),
    },
    projects: projects.rows.map(r => ({
      id: r.id,
      name: r.name,
      status: r.status,
      memberCount: parseInt(r.member_count),
      members: r.members,
    })),
  }

  if (format === 'csv') {
    const sep = ';'
    const header = ['Проект', 'Статус', 'Кол-во участников', 'Участники'].join(sep)
    const rows = result.projects.map(r =>
      [r.name, r.status, r.memberCount, r.members.map(m => m.name).join(', ')].join(sep)
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename=project_load.csv')
    return res.send('\uFEFF' + header + '\n' + rows.join('\n'))
  }

  res.json(result)
}))

/**
 * @swagger
 * /admin/reports/vacations:
 *   get:
 *     tags: [Admin]
 *     summary: Отчёт по отпускам
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: year, in: query, schema: { type: integer } }
 *       - { name: departmentId, in: query, schema: { type: integer } }
 *       - { name: format, in: query, schema: { type: string, enum: [json, csv] } }
 *     responses:
 *       200:
 *         description: Отчёт по отпускам
 */
router.get('/reports/vacations', asyncHandler(async (req, res) => {
  const year = parseInt(req.query.year) || new Date().getFullYear()
  const { departmentId, format } = req.query

  const values = [year]
  let deptFilter = ''
  if (departmentId) {
    const deptId = parseInt(departmentId)
    if (isNaN(deptId)) return res.status(400).json({ error: 'Некорректный ID отдела' })
    deptFilter = ` AND u.department_id = $2`
    values.push(deptId)
  }
  let orgFilter = ''
  if (req.org) {
    orgFilter = ` AND vr.organization_id = $${values.length + 1}`
    values.push(req.org.org_id)
  }

  const result = await query(`
    SELECT u.id, u.first_name, u.last_name, u.middle_name, u.position, d.name as department,
      COALESCE(vb.total_days, 28) as total_days,
      COALESCE(vb.used_days, 0) as used_days,
      COALESCE(vb.available_days, 28) as available_days,
      COALESCE(vb.reserved_days, 0) as reserved_days,
      (SELECT COUNT(*) FROM vacation_requests vr WHERE vr.user_id = u.id AND EXTRACT(YEAR FROM vr.created_at) = $1${orgFilter}) as request_count
    FROM users u
    LEFT JOIN departments d ON u.department_id = d.id
    LEFT JOIN vacation_balances vb ON vb.user_id = u.id AND vb.year = $1
    WHERE u.status = 'active'${deptFilter}
    ORDER BY d.name, u.last_name, u.first_name
  `, values)

  if (format === 'csv') {
    const sep = ';'
    const header = ['Фамилия', 'Имя', 'Отчество', 'Должность', 'Отдел', 'Всего дней', 'Использовано', 'Доступно', 'Зарезервировано', 'Заявлений'].join(sep)
    const rows = result.rows.map(r =>
      [r.last_name, r.first_name, r.middle_name || '', r.position, r.department || '', r.total_days, r.used_days, r.available_days, r.reserved_days, r.request_count].join(sep)
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename=vacation_report_${year}.csv`)
    return res.send('\uFEFF' + header + '\n' + rows.join('\n'))
  }

  res.json(result.rows)
}))

/**
 * @swagger
 * /admin/reports/hires:
 *   get:
 *     tags: [Admin]
 *     summary: Отчёт по наймам
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: dateFrom, in: query, schema: { type: string, format: date } }
 *       - { name: dateTo, in: query, schema: { type: string, format: date } }
 *       - { name: format, in: query, schema: { type: string, enum: [json, csv] } }
 *     responses:
 *       200:
 *         description: Отчёт по наймам
 */
router.get('/reports/hires', asyncHandler(async (req, res) => {
  const { dateFrom, dateTo, format } = req.query
  const conditions = []
  const values = []
  let idx = 1

  if (dateFrom) { conditions.push(`u.hire_date >= $${idx++}`); values.push(dateFrom) }
  if (dateTo) { conditions.push(`u.hire_date <= $${idx++}`); values.push(dateTo) }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''

  const result = await query(`
    SELECT u.id, u.first_name, u.last_name, u.middle_name, u.email, u.position, u.hire_date,
      u.status, u.role, d.name as department,
      m.first_name as manager_first, m.last_name as manager_last, m.middle_name as manager_middle
    FROM users u
    LEFT JOIN departments d ON u.department_id = d.id
    LEFT JOIN users m ON u.manager_id = m.id
    ${where}
    ORDER BY u.hire_date DESC
  `, values)

  if (format === 'csv') {
    const sep = ';'
    const header = ['Фамилия', 'Имя', 'Отчество', 'Email', 'Должность', 'Отдел', 'Дата найма', 'Статус', 'Роль', 'Руководитель'].join(sep)
    const rows = result.rows.map(r =>
      [r.last_name, r.first_name, r.middle_name || '', r.email, r.position, r.department || '', r.hire_date || '', r.status, r.role,
        r.manager_first ? [r.manager_last, r.manager_first, r.manager_middle].filter(Boolean).join(' ') : ''].join(sep)
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename=hires_report.csv')
    return res.send('\uFEFF' + header + '\n' + rows.join('\n'))
  }

  res.json(result.rows)
}))

// ===================== MODULES =====================

/**
 * @swagger
 * /admin/modules:
 *   get:
 *     tags: [Admin]
 *     summary: Получить все модули системы
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Список модулей
 */
router.get('/modules', asyncHandler(async (req, res) => {
  const result = await query('SELECT * FROM modules WHERE organization_id IS NULL ORDER BY sort_order')
  let overrides = []
  if (req.org) {
    const ovRes = await query('SELECT * FROM module_overrides WHERE org_id = $1', [req.org.org_id])
    overrides = ovRes.rows
  }
  const overrideMap = Object.fromEntries(overrides.map(o => [o.module_code, o]))
  res.json(result.rows.map(r => {
    const ov = overrideMap[r.code]
    const globalEnabled = r.is_enabled
    const isEnabledOverride = ov?.is_enabled_override ?? null
    return {
      ...r,
      locked: r.category === 'core' || r.code === 'appearance',
      global_name: r.name,
      global_is_enabled: globalEnabled,
      org_name: ov?.name || null,
      org_settings: ov?.settings || null,
      is_overridden: !!ov,
      is_enabled_override: isEnabledOverride,
      effective_enabled: globalEnabled && (isEnabledOverride !== false),
    }
  }))
}))

/**
 * @swagger
 * /admin/modules:
 *   post:
 *     tags: [Admin]
 *     summary: Создать новый модуль
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [code, name]
 *             properties:
 *               code: { type: string, example: training }
 *               name: { type: string, example: Обучение }
 *               description: { type: string }
 *               icon: { type: string, example: GraduationCap }
 *               route: { type: string, example: /training }
 *               category: { type: string, example: work, enum: [hr, work, docs, admin, general] }
 *               sort_order: { type: integer, example: 130 }
 *     responses:
 *       201:
 *         description: Модуль создан
 *       409:
 *         description: Модуль с таким кодом уже существует
 */
router.post('/modules', asyncHandler(async (req, res) => {
  const { code, name, description, icon, route, category, sort_order } = req.body
  if (!code?.trim()) throw new ValidationError('Код модуля обязателен')
  if (!name?.trim()) throw new ValidationError('Название модуля обязательно')

  const result = await query(
    `INSERT INTO modules (code, name, description, icon, route, category, sort_order, organization_id) VALUES ($1, $2, $3, $4, $5, $6, $7, NULL) RETURNING *`,
    [code.trim(), name.trim(), description || null, icon || null, route || null, category || 'general', sort_order || 0]
  )

  await logAudit(req.user.id, personName(req.user),
    'module_create', 'module', String(result.rows[0].id),
    { code: code.trim(), name: name.trim() }, req.ip, req.realUser?.id ?? null)

  res.status(201).json(result.rows[0])
}))

/**
 * @swagger
 * /admin/modules/{id}:
 *   put:
 *     tags: [Admin]
 *     summary: Обновить модуль
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string }
 *               description: { type: string }
 *               icon: { type: string }
 *               route: { type: string }
 *               category: { type: string, enum: [hr, work, docs, admin, general] }
 *               sort_order: { type: integer }
 *     responses:
 *       200:
 *         description: Модуль обновлён
 *       404:
 *         description: Модуль не найден
 */
router.put('/modules/:id', authorizeGlobalRoles('admin'), asyncHandler(async (req, res) => {
  const { id } = req.params
  const { name, description, icon, route, category, sort_order } = req.body

  const existing = await query('SELECT * FROM modules WHERE id = $1', [id])
  if (existing.rows.length === 0) throw new NotFoundError('Модуль не найден')

  const result = await query(
    `UPDATE modules SET name = COALESCE($1, name), description = COALESCE($2, description),
      icon = COALESCE($3, icon), route = COALESCE($4, route), category = COALESCE($5, category),
      sort_order = COALESCE($6, sort_order),
      updated_at = NOW() WHERE id = $7 RETURNING *`,
    [name || null, description !== undefined ? description : null, icon || null, route || null, category || null, sort_order !== undefined ? sort_order : null, id]
  )

  await logAudit(req.user.id, personName(req.user),
    'module_update', 'module', id,
    { code: existing.rows[0].code, updatedFields: Object.keys(req.body) }, req.ip, req.realUser?.id ?? null)

  res.json(result.rows[0])
}))

/**
 * @swagger
 * /admin/modules/{id}:
 *   delete:
 *     tags: [Admin]
 *     summary: Удалить модуль
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     responses:
 *       200:
 *         description: Модуль удалён
 *       404:
 *         description: Модуль не найден
 */
router.delete('/modules/:id', authorizeGlobalRoles('admin'), asyncHandler(async (req, res) => {
  const { id } = req.params
  const existing = await query('SELECT * FROM modules WHERE id = $1', [id])
  if (existing.rows.length === 0) throw new NotFoundError('Модуль не найден')
  if (existing.rows[0].category === 'core' || existing.rows[0].code === 'appearance') {
    throw new ValidationError('Базовый модуль нельзя отключить')
  }

  await query('DELETE FROM modules WHERE id = $1', [id])

  await logAudit(req.user.id, personName(req.user),
    'module_delete', 'module', id,
    { code: existing.rows[0].code, name: existing.rows[0].name }, req.ip, req.realUser?.id ?? null)

  res.json({ success: true })
}))

/**
 * @swagger
 * /admin/modules/{id}/toggle:
 *   put:
 *     tags: [Admin]
 *     summary: Включить/выключить модуль
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     responses:
 *       200:
 *         description: Статус модуля обновлён
 *       400:
 *         description: Базовый модуль нельзя отключить
 */
router.put('/modules/:id/toggle', authorizeGlobalRoles('superadmin'), asyncHandler(async (req, res) => {
  const { id } = req.params
  const existing = await query('SELECT * FROM modules WHERE id = $1', [id])
  if (existing.rows.length === 0) throw new NotFoundError('Модуль не найден')
  if (existing.rows[0].category === 'core' || existing.rows[0].code === 'appearance') {
    throw new ValidationError('Базовый модуль нельзя отключить')
  }

  const newStatus = !existing.rows[0].is_enabled
  await query('UPDATE modules SET is_enabled = $1, updated_at = NOW() WHERE id = $2', [newStatus, id])

  await logAudit(req.user.id, personName(req.user),
    'module_toggle', 'module', id,
    { module: existing.rows[0].code, name: existing.rows[0].name, enabled: newStatus }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true, enabled: newStatus })
}))

/**
 * @swagger
 * /admin/modules/{code}/org-toggle:
 *   put:
 *     tags: [Admin]
 *     summary: Локальное отключение/включение модуля для учреждения
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: code, in: path, required: true, schema: { type: string }, description: 'Код модуля' }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               enable: { type: boolean, description: 'true — сбросить переопределение (наследовать глобальное), false — отключить локально' }
 *     responses:
 *       200:
 *         description: Локальный статус модуля обновлён
 *       400:
 *         description: Модуль отключён глобально или нет контекста учреждения
 *       403:
 *         description: Нет прав
 */
router.put('/modules/:code/org-toggle', requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  const { code } = req.params
  const { enable } = req.body
  if (!req.org) throw new ValidationError('Не выбрано учреждение')

  const moduleRes = await query('SELECT id, is_enabled, name FROM modules WHERE code = $1 AND organization_id IS NULL', [code])
  if (moduleRes.rows.length === 0) throw new NotFoundError('Модуль не найден')
  if (!moduleRes.rows[0].is_enabled) {
    throw new ValidationError('Модуль отключён глобально, включение невозможно')
  }

  const moduleId = moduleRes.rows[0].id
  if (enable === false) {
    await query(`
      INSERT INTO module_overrides (org_id, module_code, is_enabled_override)
      VALUES ($1, $2, false)
      ON CONFLICT (org_id, module_code) DO UPDATE SET is_enabled_override = false, updated_at = NOW()
    `, [req.org.org_id, code])
  } else {
    await query(`
      INSERT INTO module_overrides (org_id, module_code, is_enabled_override)
      VALUES ($1, $2, NULL)
      ON CONFLICT (org_id, module_code) DO UPDATE SET is_enabled_override = NULL, updated_at = NOW()
    `, [req.org.org_id, code])
  }

  const effectiveEnabled = enable !== false
  await logAudit(req.user.id, personName(req.user),
    'module_org_toggle', 'module', String(moduleId),
    { module: code, name: moduleRes.rows[0].name, org_id: req.org.org_id, enabled: effectiveEnabled }, req.ip, req.realUser?.id ?? null)
  res.json({ success: true, enabled: effectiveEnabled })
}))

/**
 * @swagger
 * /admin/modules/enabled:
 *   get:
 *     tags: [Admin]
 *     summary: Получить список включённых модулей (публичный)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Включённые модули
 */
router.get('/modules/enabled', asyncHandler(async (req, res) => {
  const result = await query('SELECT code FROM modules WHERE is_enabled = true')
  res.json(result.rows.map(r => r.code))
}))

/**
 * @swagger
 * /admin/modules/{id}/settings:
 *   get:
 *     tags: [Admin]
 *     summary: Получить настройки модуля
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: string }, description: 'Код модуля (vacation, calendar, notifications, auth)' }
 *     responses:
 *       200:
 *         description: Настройки модуля (JSONB)
 *       404:
 *         description: Модуль не найден
 */
router.get('/modules/:id/settings', asyncHandler(async (req, res) => {
  const { id } = req.params
  const globalRes = await query('SELECT settings FROM modules WHERE code = $1', [id])
  if (globalRes.rows.length === 0) throw new NotFoundError('Модуль не найден')
  const globalSettings = globalRes.rows[0].settings || {}
  if (req.org) {
    const ovRes = await query('SELECT settings FROM module_overrides WHERE org_id = $1 AND module_code = $2', [req.org.org_id, id])
    if (ovRes.rows.length > 0 && ovRes.rows[0].settings) {
      res.json({ ...globalSettings, ...ovRes.rows[0].settings })
      return
    }
  }
  res.json(globalSettings)
}))

/**
 * @swagger
 * /admin/modules/{id}/settings:
 *   patch:
 *     tags: [Admin]
 *     summary: Обновить настройки модуля
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: string }, description: 'Код модуля (vacation, calendar, notifications, auth)' }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: Произвольные настройки модуля (JSONB)
 *             properties:
 *               contentTemplates:
 *                 readOnly: true
 *                 description: 'Содержание уведомлений меняется только через /admin/notification-templates/{type}'
 *               emailDeliveryPaused:
 *                 type: boolean
 *                 readOnly: true
 *                 description: 'Рассылка управляется только через /admin/notifications/email-delivery'
 *     responses:
 *       200:
 *         description: 'Настройки обновлены. В аудит логируются только измененные ключи'
 *       404:
 *         description: Модуль не найден
 */
router.patch('/modules/:id/settings', asyncHandler(async (req, res) => {
  const { id } = req.params
  const globalRes = await query('SELECT id, settings FROM modules WHERE code = $1', [id])
  if (globalRes.rows.length === 0) throw new NotFoundError('Модуль не найден')

  const oldSettings = globalRes.rows[0].settings || {}
  let settingsToSave = req.body

  if (id === 'notifications') {
    const { contentTemplates, emailDeliveryPaused, ...otherSettings } = settingsToSave
    settingsToSave = otherSettings
  }

  if (id === 'auth' && keycloakConfig.enabled) {
    const KC_STRIPPED_KEYS = [
      'minLength', 'requireUppercase', 'requireLowercase', 'requireDigit', 'requireSpecial',
      'passwordExpiry', 'passwordHistory',
      'mfaType', 'totpEnabled', 'smsEnabled', 'emailCodeEnabled', 'pushEnabled', 'mfaGracePeriod',
      'ldapUrl', 'ldapBindDn', 'ldapBindPassword', 'ldapBaseDn', 'ldapUserFilter', 'ldapUsernameAttr',
      'ssoProviders',
    ]
    settingsToSave = { ...req.body }
    for (const key of KC_STRIPPED_KEYS) delete settingsToSave[key]
  }

  const isSuperadmin = req.user.role === 'superadmin'

  if (isSuperadmin) {
    const result = await query(
      `UPDATE modules SET settings = $1::jsonb || CASE WHEN code = 'notifications'
         THEN jsonb_build_object('contentTemplates', COALESCE(settings->'contentTemplates', '{}'::jsonb),
           'emailDeliveryPaused', COALESCE(settings->'emailDeliveryPaused', 'false'::jsonb))
         ELSE '{}'::jsonb END, updated_at = NOW() WHERE code = $2 RETURNING settings`,
      [JSON.stringify(settingsToSave), id]
    )
    const changed = {}
    for (const key of Object.keys(settingsToSave)) {
      const oldVal = oldSettings[key]
      const newVal = settingsToSave[key]
      if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
        changed[key] = { old: oldVal ?? null, new: newVal }
      }
    }
    await logAudit(req.user.id, personName(req.user),
      'module_settings_update', 'module', String(globalRes.rows[0].id), { changed, scope: 'global' }, req.ip, req.realUser?.id ?? null)
    res.json(result.rows[0].settings)
  } else if (req.org) {
    await query(`
      INSERT INTO module_overrides (org_id, module_code, settings)
      VALUES ($1, $2, $3)
      ON CONFLICT (org_id, module_code) DO UPDATE SET settings = EXCLUDED.settings, updated_at = NOW()
    `, [req.org.org_id, id, JSON.stringify(settingsToSave)])
    await logAudit(req.user.id, personName(req.user),
      'module_settings_update', 'module', String(globalRes.rows[0].id), { scope: 'org', org_id: req.org.org_id }, req.ip, req.realUser?.id ?? null)
    res.json(settingsToSave)
  } else {
    res.json(settingsToSave)
  }

  if (id === 'auth') {
    const oldSL = Number(oldSettings.sessionLifetime)
    const newSL = Number(req.body.sessionLifetime)
    const oldRL = Number(oldSettings.refreshLifetime)
    const newRL = Number(req.body.refreshLifetime)
    if (oldSL !== newSL || oldRL !== newRL) {
      syncKcSessionSettings({
        sessionLifetimeMinutes: Number(req.body.sessionLifetime) || 480,
        refreshLifetimeDays: Number(req.body.refreshLifetime) || 7,
      }).catch((err) => console.error('[KC] syncKcSessionSettings:', err.message))
    }
  }
}))

/**
 * @swagger
 * /admin/notification-templates:
 *   get:
 *     tags: [Admin]
 *     summary: Содержание системных уведомлений для всех учреждений
 *     description: 'Доступно только суперадминистратору. Рассылки редактируются при создании рассылки. Изменения шаблонов применяются к новым уведомлениям в кабинете, письмах и push.'
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Шаблоны, стандартные значения, доступные переменные и данные предпросмотра
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   type: { type: string }
 *                   name: { type: string }
 *                   variables:
 *                     type: array
 *                     items:
 *                       type: object
 *                       properties:
 *                         key: { type: string }
 *                         label: { type: string }
 *                   defaults:
 *                     type: object
 *                     properties:
 *                       title: { type: string }
 *                       body: { type: string }
 *                   template:
 *                     type: object
 *                     nullable: true
 *                     properties:
 *                       title: { type: string }
 *                       body: { type: string }
 *                   sample: { type: object, additionalProperties: { type: string } }
 *       401:
 *         description: Требуется авторизация
 *       403:
 *         description: Требуется роль суперадминистратора
 *       404:
 *         description: Модуль уведомлений не найден
 * /admin/notification-templates/{type}:
 *   put:
 *     tags: [Admin]
 *     summary: Сохранить или сбросить содержание уведомления
 *     description: 'Доступно только суперадминистратору. template=null восстанавливает стандартную обработку. Ссылки перехода сохраняются автоматически. Поддерживаются только переменные из GET /admin/notification-templates.'
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: type, in: path, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [template]
 *             properties:
 *               template:
 *                 type: object
 *                 nullable: true
 *                 required: [title, body]
 *                 additionalProperties: false
 *                 properties:
 *                   title: { type: string, minLength: 1, maxLength: 200 }
 *                   body: { type: string, minLength: 1, maxLength: 5000 }
 *     responses:
 *       200:
 *         description: Актуальный список шаблонов в формате GET /admin/notification-templates
 *       400:
 *         description: Некорректный шаблон, неизвестный тип или переменная
 *       401:
 *         description: Требуется авторизация
 *       403:
 *         description: Требуется роль суперадминистратора
 *       404:
 *         description: Модуль уведомлений не найден
 */
router.get('/notification-templates', authorizeGlobalRoles('superadmin'), requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  const result = await query("SELECT settings FROM modules WHERE code = 'notifications'")
  if (!result.rows.length) throw new NotFoundError('Модуль уведомлений не найден')
  res.json(listNotificationTemplates(result.rows[0].settings?.contentTemplates))
}))

/**
 * @swagger
 * /admin/notification-templates/preview:
 *   post:
 *     tags: [Admin]
 *     summary: Предпросмотр письма уведомления по черновику шаблона
 *     description: 'Доступно только суперадминистратору. Рендерит письмо в актуальном дизайне без сохранения: переменные в заголовке и тексте остаются как есть ({{имя}}), редактируемые зоны помечены data-editable, остальные блоки заполняются демо-данными. Необязательный sample переопределяет демо-данные (только известные ключи, строки до 500 символов).'
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [type, title, body]
 *             properties:
 *               type: { type: string }
 *               title: { type: string, maxLength: 500 }
 *               body: { type: string, maxLength: 10000 }
 *               sample: { type: object, additionalProperties: { type: string } }
 *     responses:
 *       200:
 *         description: 'Тема, HTML и текстовая версия письма с сырыми переменными и итоговые демо-данные: { subject, html, text, sample }'
 *       400: { description: Неизвестный тип, некорректные поля или демо-данные }
 *       401: { description: Требуется авторизация }
 *       403: { description: Требуется роль суперадминистратора }
 */
router.post('/notification-templates/preview', authorizeGlobalRoles('superadmin'), requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  const { type, title, body, sample } = req.body ?? {}
  const mergedSample = mergeNotificationSample(type, sample)
  if (typeof title !== 'string' || typeof body !== 'string' || !title.trim() || !body.trim() || title.length > 500 || body.length > 10000) {
    throw new ValidationError('Укажите заголовок и текст уведомления')
  }
  await preloadWorkingCalendar()
  const data = { ...mergedSample, status: 'approved', notificationCopy: { title, body } }
  const email = renderEmail({ type, data, user_id: null, preview: true })
  res.json({ subject: email.subject, html: email.html, text: email.text, sample: mergedSample })
}))

router.put('/notification-templates/:type', authorizeGlobalRoles('superadmin'), requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  const { type } = req.params
  const template = validateNotificationTemplate(type, req.body?.template)
  const result = await query(
    `UPDATE modules SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{contentTemplates}',
       COALESCE(settings->'contentTemplates', '{}'::jsonb) || $1::jsonb), updated_at = NOW()
     WHERE code = 'notifications' RETURNING id, settings`,
    [JSON.stringify({ [type]: template })]
  )
  if (!result.rows.length) throw new NotFoundError('Модуль уведомлений не найден')
  await logAudit(req.user.id, personName(req.user), 'notification_template_update', 'module', String(result.rows[0].id),
    { type, template, scope: 'global' }, req.ip, req.realUser?.id ?? null)
  res.json(listNotificationTemplates(result.rows[0].settings?.contentTemplates))
}))

router.put('/modules/:code/override', requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  const { code } = req.params
  const { name } = req.body
  if (!req.org) throw new ForbiddenError()
  const existing = await query('SELECT id FROM modules WHERE code = $1', [code])
  if (existing.rows.length === 0) throw new NotFoundError('Модуль не найден')
  await query(`
    INSERT INTO module_overrides (org_id, module_code, name)
    VALUES ($1, $2, $3)
    ON CONFLICT (org_id, module_code) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()
  `, [req.org.org_id, code, name?.trim() || null])
  res.json({ success: true })
}))

router.delete('/modules/:code/override', requirePermission('admin:settings'), asyncHandler(async (req, res) => {
  const { code } = req.params
  if (!req.org) throw new ForbiddenError()
  await query('DELETE FROM module_overrides WHERE org_id = $1 AND module_code = $2', [req.org.org_id, code])
  res.json({ success: true })
}))

// ===================== MINI-AGENT =====================

router.get('/assistant/agent-status', asyncHandler(async (req, res) => {
  const statusQ = orgScopedQuery(
    `SELECT key, value FROM system_settings WHERE key IN ('assistant_agent_port')`,
    [],
    req
  )
  const { rows } = await query(statusQ.text, statusQ.values)
  const port = rows.find(r => r.key === 'assistant_agent_port')?.value || '8642'
  try {
    const healthRes = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(3000) })
    res.json({ status: healthRes.ok ? 'running' : 'stopped' })
  } catch {
    res.json({ status: 'stopped' })
  }
}))

router.post('/assistant/agent-toggle', asyncHandler(async (req, res) => {
  const { enabled } = req.body
  const toggleQ = orgScopedQuery(
    `SELECT value FROM system_settings WHERE key = 'assistant_agent_port'`,
    [],
    req
  )
  const { rows: settings } = await query(toggleQ.text, toggleQ.values)
  const port = settings[0]?.value || '8642'

  const { execFileSync } = await import('child_process')

  try {
    if (enabled) {
      execFileSync('docker', ['rm', '-f', 'worker-cabinet-mini-agent'], { cwd: COMPOSE_ROOT, timeout: 10000, stdio: 'ignore' })
      execFileSync('docker', ['compose', '-f', 'docker/mini-agent/docker-compose.yml', 'up', '-d'], {
        cwd: COMPOSE_ROOT, timeout: 30000, stdio: 'ignore',
        env: { ...process.env, MINI_AGENT_PORT: port },
      })
    } else {
      execFileSync('docker', ['compose', '-f', 'docker/mini-agent/docker-compose.yml', 'down'], { cwd: COMPOSE_ROOT, timeout: 15000, stdio: 'ignore' })
    }
  } catch (e) {
    return res.json({ success: false, message: `Контейнер: ${e.message}` })
  }

  res.json({ success: true })
}))

router.post('/assistant/agent-config', asyncHandler(async (req, res) => {
  const configQ = orgScopedQuery(
    `SELECT key, value FROM system_settings WHERE key IN ('assistant_agent_model', 'assistant_agent_base_url')`,
    [],
    req
  )
  const { rows } = await query(configQ.text, configQ.values)
  const map = Object.fromEntries(rows.map(r => [r.key, r.value]))

  const model = map.assistant_agent_model || 'qwen2.5:3b'
  const baseUrl = map.assistant_agent_base_url || 'http://host.docker.internal:11434/v1'

  const { execFileSync } = await import('child_process')

  try {
    const net = execFileSync(
      'docker',
      ['inspect', process.env.HOSTNAME || '', '--format', '{{range $k,$v := .NetworkSettings.Networks}}{{end}}'],
      { timeout: 5000, encoding: 'utf-8' }
    ).trim()
    execFileSync('docker', [
      'rm', '-f', 'worker-cabinet-mini-agent',
    ], { timeout: 10000, stdio: 'ignore' })
    execFileSync('docker', [
      'run', '-d',
      '--name', 'worker-cabinet-mini-agent',
      '--restart', 'unless-stopped',
      '--network', net,
      '--network-alias', 'mini-agent',
      '-e', `MODEL=${model}`,
      '-e', `BASE_URL=${baseUrl}`,
      '-p', '127.0.0.1:8642:8642',
      'vatai12/worker-cabinet-mini-agent:latest',
    ], { timeout: 30000, stdio: 'ignore' })
  } catch (e) {
    return res.json({ success: false, message: e.message })
  }

  await logAudit(req.user.id, personName(req.user),
    'agent_config_update', 'system', null, { model, baseUrl }, req.ip, req.realUser?.id ?? null)

  res.json({ success: true })
}))

// ===================== OLLAMA MODELS =====================

const OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434'

router.get('/assistant/models', asyncHandler(async (req, res) => {
  try {
    const r = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(5000) })
    const data = await r.json()
    res.json(data)
  } catch {
    res.json({ models: [] })
  }
}))

router.post('/assistant/models/pull', asyncHandler(async (req, res) => {
  const { model } = req.body
  if (!model) return res.status(400).json({ error: 'Укажите модель' })

  const pullRes = await fetch(`${OLLAMA_URL}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: model, stream: true }),
  })

  if (!pullRes.ok) {
    const errText = await pullRes.text().catch(() => 'unknown')
    return res.status(502).json({ error: `Ollama: ${pullRes.status} ${errText}` })
  }

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')

  if (pullRes.body) {
    const reader = pullRes.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        res.write(value)
      }
    } catch (e) {
      console.error('Pull stream error:', e.message)
    }
  }

  res.end()
}))

// ===================== ROLE MAPPINGS =====================

/**
 * @swagger
 * /admin/role-mappings:
 *   get:
 *     tags: [Admin]
 *     summary: 'Получить правила маппинга должность → org_role (доступно для ролей: admin, superadmin)'
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: 'Список активных правил, отсортирован по position_pattern, org_role'
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   id: { type: integer }
 *                   position_pattern: { type: string }
 *                   org_role: { type: string, enum: [employee, manager, hr, admin] }
 *                   is_active: { type: boolean }
 *                   created_at: { type: string, format: date-time }
 *                   updated_at: { type: string, format: date-time }
 */
router.get('/role-mappings', requirePermission('admin:roles'), asyncHandler(async (req, res) => {
  const result = await query(
    'SELECT * FROM role_mapping_rules WHERE is_active = true ORDER BY position_pattern, org_role'
  )
  res.json(result.rows)
}))

/**
 * @swagger
 * /admin/role-mappings:
 *   post:
 *     tags: [Admin]
 *     summary: 'Создать правило маппинга (доступно для ролей: admin, superadmin)'
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [position_pattern, org_role]
 *             properties:
 *               position_pattern: { type: string, description: 'Подстрока для сопоставления с users.position' }
 *               org_role: { type: string, enum: [employee, manager, hr, admin] }
 *     responses:
 *       201:
 *         description: Правило создано
 *       400:
 *         description: Ошибка валидации
 */
router.post('/role-mappings', requirePermission('admin:roles'), asyncHandler(async (req, res) => {
  const { position_pattern, org_role } = req.body
  if (!position_pattern?.trim()) throw new ValidationError('Должность (шаблон) обязательна')
  if (!VALID_MAPPING_ROLES.includes(org_role)) throw new ValidationError('Недопустимая роль')
  const result = await query(
    'INSERT INTO role_mapping_rules (position_pattern, org_role) VALUES ($1, $2) RETURNING *',
    [position_pattern.trim(), org_role]
  )
  res.status(201).json(result.rows[0])
}))

/**
 * @swagger
 * /admin/role-mappings/{id}:
 *   put:
 *     tags: [Admin]
 *     summary: 'Обновить правило маппинга (доступно для ролей: admin, superadmin)'
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               position_pattern: { type: string }
 *               org_role: { type: string, enum: [employee, manager, hr, admin] }
 *               is_active: { type: boolean }
 *     responses:
 *       200:
 *         description: Правило обновлено
 *       404:
 *         description: Правило не найдено
 */
router.put('/role-mappings/:id', requirePermission('admin:roles'), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id)
  if (Number.isNaN(id)) throw new ValidationError('Некорректный идентификатор правила')
  const { position_pattern, org_role, is_active } = req.body
  const updates = []
  const values = []
  let paramIndex = 1
  if (position_pattern !== undefined) {
    if (!String(position_pattern).trim()) throw new ValidationError('Должность (шаблон) обязательна')
    updates.push(`position_pattern = $${paramIndex++}`)
    values.push(String(position_pattern).trim())
  }
  if (org_role !== undefined) {
    if (!VALID_MAPPING_ROLES.includes(org_role)) throw new ValidationError('Недопустимая роль')
    updates.push(`org_role = $${paramIndex++}`)
    values.push(org_role)
  }
  if (is_active !== undefined) {
    updates.push(`is_active = $${paramIndex++}`)
    values.push(Boolean(is_active))
  }
  if (updates.length === 0) throw new ValidationError('Нет данных для обновления')
  updates.push('updated_at = NOW()')
  values.push(id)
  const result = await query(
    `UPDATE role_mapping_rules SET ${updates.join(', ')} WHERE id = $${paramIndex} RETURNING *`,
    values
  )
  if (result.rows.length === 0) throw new NotFoundError('Правило не найдено')
  res.json(result.rows[0])
}))

/**
 * @swagger
 * /admin/role-mappings/{id}:
 *   delete:
 *     tags: [Admin]
 *     summary: 'Удалить правило маппинга (доступно для ролей: admin, superadmin)'
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: id, in: path, required: true, schema: { type: integer } }
 *     responses:
 *       200:
 *         description: Правило удалено
 *       404:
 *         description: Правило не найдено
 */
router.delete('/role-mappings/:id', requirePermission('admin:roles'), asyncHandler(async (req, res) => {
  const id = parseInt(req.params.id)
  if (Number.isNaN(id)) throw new ValidationError('Некорректный идентификатор правила')
  const result = await query('DELETE FROM role_mapping_rules WHERE id = $1 RETURNING id', [id])
  if (result.rows.length === 0) throw new NotFoundError('Правило не найдено')
  res.json({ success: true })
}))

// ===================== TEST CONTOUR =====================

router.get('/test-data', requireRealSuperadmin, asyncHandler(async (req, res) => {
  res.json(await getTestDataState(req))
}))

router.post('/test-data', requireRealSuperadmin, asyncHandler(async (req, res) => {
  let orgId = req.org?.org_id || null
  if (!orgId) {
    const own = await query(
      `SELECT uo.org_id FROM user_organizations uo
       JOIN organizations o ON o.id = uo.org_id
       WHERE uo.user_id = $1 AND uo.is_active = true AND o.is_active = true
       ORDER BY uo.is_primary DESC, uo.org_id ASC LIMIT 1`,
      [req.realUser?.id || req.user.id]
    )
    orgId = own.rows[0]?.org_id
      || (await query(`SELECT id FROM organizations WHERE is_active = true ORDER BY id ASC LIMIT 1`)).rows[0]?.id
      || null
  }
  if (!orgId) throw new ValidationError('Не найдено ни одной активной организации')
  const client = await getClient()
  try {
    await client.query('BEGIN')
    let dept = (await client.query(
      `SELECT id FROM departments WHERE name = $1 AND organization_id = $2`,
      [TEST_DEPT_NAME, orgId]
    )).rows[0]
    if (!dept) {
      dept = (await client.query(
        `INSERT INTO departments (name, organization_id, is_test) VALUES ($1, $2, true) RETURNING id`,
        [TEST_DEPT_NAME, orgId]
      )).rows[0]
    } else {
      await client.query(`UPDATE departments SET is_test = true WHERE id = $1`, [dept.id])
    }
    const deptId = dept.id
    const passwordHash = await bcrypt.hash('password123', 10)
    const created = []
    for (const tu of TEST_USERS) {
      let u = (await client.query(`SELECT id FROM users WHERE email = $1`, [tu.email])).rows[0]
      if (!u) {
        u = (await client.query(
          `INSERT INTO users (email, password_hash, first_name, last_name, role, status, position, department_id, hire_date, is_test)
           VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, CURRENT_DATE, true) RETURNING id`,
          [tu.email, passwordHash, tu.first_name, tu.last_name, tu.role, tu.position, deptId]
        )).rows[0]
      } else {
        await client.query(
          `UPDATE users SET is_test = true, status = 'active', role = $2, department_id = $3, position = $4, password_hash = $5 WHERE id = $1`,
          [u.id, tu.role, deptId, tu.position, passwordHash]
        )
      }
      await client.query(
        `INSERT INTO user_organizations (user_id, org_id, org_role, is_active, is_primary)
         VALUES ($1, $2, $3, true, true)
         ON CONFLICT (user_id, org_id) DO UPDATE SET org_role = EXCLUDED.org_role, is_active = true, is_primary = true`,
        [u.id, orgId, tu.org_role]
      )
      created.push({ id: u.id, ...tu })
    }
    const mgr = created.find((c) => c.role === 'manager')
    const emp = created.find((c) => c.role === 'employee')
    if (mgr) {
      await client.query(`UPDATE departments SET manager_id = $1 WHERE id = $2`, [mgr.id, deptId])
      await client.query(
        `UPDATE users SET manager_id = $1 WHERE is_test = true AND department_id = $2 AND id <> $1`,
        [mgr.id, deptId]
      )
    }

    if (emp) {
      await client.query(
        `INSERT INTO vacation_balances (user_id, total_days, used_days, available_days, reserved_days, organization_id)
         SELECT $1, 28, 0, 28, 0, $2
         WHERE NOT EXISTS (SELECT 1 FROM vacation_balances WHERE user_id = $1 AND organization_id = $2)`,
        [emp.id, orgId]
      )
      const hasReq = await client.query(
        `SELECT 1 FROM vacation_requests WHERE user_id = $1 AND transferred_from_id IS NULL LIMIT 1`,
        [emp.id]
      )
      if (hasReq.rows.length === 0) {
        const vt = (await client.query(
          `SELECT id FROM vacation_types WHERE organization_id = $1 ORDER BY id LIMIT 1`,
          [orgId]
        )).rows[0]
        const stId = (await client.query(`SELECT id FROM request_statuses WHERE code = 'on_approval'`)).rows[0]
        if (vt && stId) {
          const start = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10)
          const end = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10)
          const vrRes = await client.query(
            `INSERT INTO vacation_requests (user_id, start_date, end_date, duration, vacation_type_id, status_id, approver_id, organization_id, created_at)
             VALUES ($1, $2, $3, 5, $4, $5, $6, $7, NOW() - INTERVAL '1 day') RETURNING id`,
            [emp.id, start, end, vt.id, stId.id, mgr ? mgr.id : null, orgId]
          )
          await client.query(
            `INSERT INTO vacation_request_status_history (request_id, status_id, changed_by, organization_id)
             VALUES ($1, $2, $3, $4)`,
            [vrRes.rows[0].id, stId.id, emp.id, orgId]
          ).catch(() => {})
        }
      }
    }

    await client.query('COMMIT')
    invalidatePermissionCache()
    res.status(201).json(await getTestDataState(req))
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}))

router.delete('/test-data', requireRealSuperadmin, asyncHandler(async (req, res) => {
  await query(`UPDATE users SET status = 'inactive' WHERE is_test = true AND email = ANY($1)`, [TEST_USER_EMAILS])
  res.json(await getTestDataState(req))
}))

const BANNER_LEVELS = ['info', 'warning', 'danger']

function parseBannerPayload(body) {
  const level = body.level
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  const isActive = body.isActive !== false
  if (!BANNER_LEVELS.includes(level)) {
    throw new ValidationError('Уровень должен быть одним из: info, warning, danger')
  }
  if (text.length > 500) {
    throw new ValidationError('Текст баннера не должен превышать 500 символов')
  }
  if (isActive && text.length === 0) {
    throw new ValidationError('Текст баннера обязателен')
  }
  return { level, text, isActive }
}

async function upsertBanner(scope, organizationId, { level, text, isActive }, userId) {
  const result = await query(
    `INSERT INTO app_banners (scope, organization_id, level, text, is_active, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (scope, COALESCE(organization_id, 0)) DO UPDATE SET
       level = EXCLUDED.level,
       text = EXCLUDED.text,
       is_active = EXCLUDED.is_active,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING level, text, is_active AS "isActive"`,
    [scope, organizationId, level, text, isActive, userId]
  )
  return result.rows[0]
}

/**
 * @swagger
 * /admin/banner:
 *   get:
 *     tags: [Admin]
 *     summary: Текущий глобальный баннер (только супер-админ)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: 'Текущие значения { level, text, isActive } или null'
 *   put:
 *     tags: [Admin]
 *     summary: Создать/обновить глобальный баннер (только супер-админ)
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [level]
 *             properties:
 *               level: { type: string, enum: [info, warning, danger] }
 *               text: { type: string, maxLength: 500 }
 *               isActive: { type: boolean, default: true }
 *     responses:
 *       200:
 *         description: Баннер сохранён
 *       400:
 *         description: Ошибка валидации
 */
router.get('/banner', authenticateToken, authorizeGlobalRoles('superadmin'), asyncHandler(async (req, res) => {
  const result = await query(
    'SELECT level, text, is_active AS "isActive" FROM app_banners WHERE scope = \'global\' LIMIT 1'
  )
  res.json(result.rows[0] || null)
}))

router.put('/banner', authenticateToken, authorizeGlobalRoles('superadmin'), asyncHandler(async (req, res) => {
  const payload = parseBannerPayload(req.body)
  res.json(await upsertBanner('global', null, payload, req.user.id))
}))

/**
 * @swagger
 * /admin/banner/org:
 *   get:
 *     tags: [Admin]
 *     summary: 'Текущий баннер организации по X-Organization-Id (админ организации или супер-админ)'
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: X-Organization-Id, in: header, required: true, schema: { type: integer } }
 *     responses:
 *       200:
 *         description: 'Текущие значения { level, text, isActive } или null'
 *       400:
 *         description: Не выбрана организация
 *       403:
 *         description: Нет прав на организацию
 *   put:
 *     tags: [Admin]
 *     summary: 'Создать/обновить баннер организации по X-Organization-Id (админ организации или супер-админ)'
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: X-Organization-Id, in: header, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [level]
 *             properties:
 *               level: { type: string, enum: [info, warning, danger] }
 *               text: { type: string, maxLength: 500 }
 *               isActive: { type: boolean, default: true }
 *     responses:
 *       200:
 *         description: Баннер сохранён
 *       400:
 *         description: Не выбрана организация или ошибка валидации
 *       403:
 *         description: Нет прав на организацию
 */
async function requireOrgBannerAccess(req) {
  const orgId = parseInt(req.headers['x-organization-id'])
  if (!orgId) throw new ValidationError('Не выбрана организация')
  if (req.user.role === 'superadmin' || req.user.role === 'admin') return orgId
  const check = await query(
    "SELECT 1 FROM user_organizations WHERE user_id = $1 AND org_id = $2 AND org_role = 'admin' AND is_active = true",
    [req.user.id, orgId]
  )
  if (check.rows.length === 0) throw new ForbiddenError('Нет прав на управление баннером этой организации')
  return orgId
}

router.get('/banner/org', authenticateToken, asyncHandler(async (req, res) => {
  const orgId = await requireOrgBannerAccess(req)
  const result = await query(
    'SELECT level, text, is_active AS "isActive" FROM app_banners WHERE scope = \'org\' AND organization_id = $1 LIMIT 1',
    [orgId]
  )
  res.json(result.rows[0] || null)
}))

router.put('/banner/org', authenticateToken, asyncHandler(async (req, res) => {
  const orgId = await requireOrgBannerAccess(req)
  const payload = parseBannerPayload(req.body)
  res.json(await upsertBanner('org', orgId, payload, req.user.id))
}))

export default router
