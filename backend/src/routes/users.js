import express from 'express'
import { query } from '../config/database.js'
import { authenticateToken } from '../middleware/auth.js'
import { asyncHandler, ValidationError, ForbiddenError, NotFoundError } from '../middleware/errors.js'
import { uploadAvatar } from '../middleware/upload.js'
import { uploadToS3, getS3FileUrl, deleteFromS3, S3_ENDPOINT, S3_BUCKET, S3_PUBLIC_URL } from '../config/s3.js'
import { orgScopedQuery, currentOrgId } from '../lib/orgQuery.js'
import { excludeTest } from '../utils/testScope.js'
import { getVisibleColleagueIds } from '../lib/colleagues.js'
import { syncMembershipDepartment } from '../lib/departmentMembers.js'
import { revokeAllUserSessions } from '../lib/sessionTokens.js'
import { phrasePrefixPattern, wordPrefixPatterns } from '../lib/wordSearch.js'
import { getKcUserLdapDn, setKcUserEnabled, updateKcUserRole } from '../config/keycloak.js'
import { requirePermission, hasPermission } from '../lib/permissions.js'
import { extractLdapDn } from '../lib/ldapDn.js'
import ExcelJS from 'exceljs'
import { STAFF_REPORTS, STAFF_YEARLY, buildStaffReport } from '../lib/staffReports.js'
import { sendReportXlsx } from '../lib/vacationReports.js'
import { suggestGenitive } from '../lib/nameGenitive.js'
import { isUiThemeId, getUserUiTheme } from '../lib/uiThemes.js'

const ELEVATED_ROLES = ['admin', 'superadmin', 'director']

const router = express.Router()

async function checkProfileAccess(req, targetId) {
  const currentUser = req.user
  if (currentUser.id === targetId || currentUser.role === 'superadmin') return true
  if (!req.org) return true
  const membership = await query(
    'SELECT 1 FROM user_organizations WHERE user_id = $1 AND org_id = $2 AND is_active = true',
    [targetId, req.org.org_id]
  )
  return membership.rows.length > 0
}

// Stricter than checkProfileAccess: editing someone else's profile requires hr/admin,
// not just shared org membership (which is enough to *view* a colleague's profile).
function checkProfileEditAccess(req, targetId) {
  const currentUser = req.user
  if (currentUser.id === targetId || currentUser.role === 'superadmin') return true
  if (['hr', 'admin'].includes(currentUser.role)) return true
  if (req.org?.org_role && ['hr', 'admin'].includes(req.org.org_role)) return true
  return false
}

function s3KeyFromAvatarUrl(url) {
  if (!url) return null
  const prefixes = S3_PUBLIC_URL
    ? [`${S3_PUBLIC_URL}/${S3_BUCKET}/`, `${S3_ENDPOINT}/${S3_BUCKET}/`]
    : [`${S3_ENDPOINT}/${S3_BUCKET}/`]
  const prefix = prefixes.find((p) => url.startsWith(p))
  if (!prefix) return null
  try {
    return decodeURIComponent(url.slice(prefix.length))
  } catch {
    return null
  }
}

// Get all unique skills
/**
 * @swagger
 * /users/skills/all:
 *   get:
 *     tags: [Users]
 *     summary: Получить все теги (справочник)
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Список тегов
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   id: { type: integer }
 *                   name: { type: string }
 */
router.get('/skills/all', authenticateToken, async (req, res) => {
  try {
    const skillsQuery = orgScopedQuery('SELECT id, name FROM skills_dictionary ORDER BY name', [], req)
    const result = await query(skillsQuery.text, skillsQuery.values)
    res.json(result.rows)
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error fetching all skills:', error)
    res.status(500).json({ error: 'Failed to fetch skills' })
  }
})

// Get all unique positions
/**
 * @swagger
 * /users/positions/all:
 *   get:
 *     tags: [Users]
 *     summary: Получить все должности
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Список должностей
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items: { type: string }
 */
router.get('/positions/all', authenticateToken, async (req, res) => {
  try {
    let sql = 'SELECT DISTINCT position FROM users'
    const params = []
    let joinClause = ''
    let whereClause = ' WHERE position IS NOT NULL'
    if (req.org) {
      joinClause = ' JOIN user_organizations uo ON users.id = uo.user_id'
      whereClause = ` WHERE position IS NOT NULL AND uo.org_id = $${params.length + 1}`
      params.push(currentOrgId(req))
    }
    sql += joinClause + whereClause + ' ORDER BY position'
    const result = await query(sql, params)
    res.json(result.rows.map(r => r.position))
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error fetching all positions:', error)
    res.status(500).json({ error: 'Failed to fetch positions' })
  }
})

// Search users (for adding members to projects - no role restriction)
/**
 * @swagger
 * /users/search:
 *   get:
 *     tags: [Users]
 *     summary: Поиск пользователей
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: departmentId
 *         schema: { type: string }
 *         description: Фильтр по отделу(ам) — id или список id через запятую; в глобальном режиме учитываются отделы всех активных членств
 *       - in: query
 *         name: q
 *         schema: { type: string }
 *         description: Поисковый запрос (основное или второе ФИО, email, должность, теги, активные организации сотрудника)
 *       - in: query
 *         name: tagId
 *         schema: { type: string }
 *         description: Фильтр по тегу(ам) (skills_dictionary.id) — id или список id через запятую
 *       - in: query
 *         name: position
 *         schema: { type: string }
 *         description: Фильтр по должности(ям) — значение или список через запятую
 *       - in: query
 *         name: status
 *         schema: { type: string }
 *         description: Фильтр по статусу(ам) — значение или список через запятую
 *       - in: query
 *         name: orgRole
 *         schema: { type: string, enum: [employee, manager, hr, admin] }
 *         description: Фильтр по роли в организации (требует контекста организации)
 *       - in: query
 *         name: includeInactive
 *         schema: { type: string, enum: ['true', 'false'], default: 'false' }
 *         description: Включить неактивных членов организации (по умолчанию только активные)
 *       - in: query
 *         name: orgIsActive
 *         schema: { type: string }
 *         description: 'Фильтр по активности в организации: true, false, или true,false — игнорирует includeInactive'
 *       - in: query
 *         name: year
 *         schema: { type: integer }
 *         description: Год для баланса отпуска — добавляются total_days/used_days/reserved_days/available_days выбранной организации, а в глобальном режиме основной активной организации сотрудника
 *       - in: query
 *         name: page
 *         schema: { type: integer }
 *         description: Номер страницы — при передаче ответ оборачивается в { data, total, page, limit } вместо плоского массива
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20 }
 *       - in: query
 *         name: userId
 *         schema: { type: integer }
 *       - in: query
 *         name: format
 *         description: 'xlsx — выгрузка в Excel (без page, требует users:edit)'
 *         schema: { type: string, enum: [xlsx] }
 *     responses:
 *       200:
 *         description: Список пользователей (плоский массив, либо { data, total, page, limit } если передан page)
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items: { $ref: '#/components/schemas/User' }
 */
/**
 * @swagger
 * /users/reports/{type}:
 *   get:
 *     tags: [Users]
 *     summary: Отчёты по персоналу текущей организации
 *     description: 'type — headcount | hires | tenure | positions | structure | activity'
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: type
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: year
 *         schema: { type: integer }
 *       - in: query
 *         name: departmentId
 *         schema: { type: string }
 *       - in: query
 *         name: format
 *         schema: { type: string, enum: [xlsx] }
 *     responses:
 *       200:
 *         description: '{ title, columns, rows, summary, totals, charts } или файл xlsx'
 */
router.get('/reports/:type', authenticateToken, requirePermission('staff:reports'), asyncHandler(async (req, res) => {
  if (!STAFF_REPORTS[req.params.type]) throw new NotFoundError('Отчёт не найден')
  const orgId = currentOrgId(req)
  if (!orgId) throw new ValidationError('Не выбрана организация')
  const year = parseInt(req.query.year) || new Date().getFullYear()
  const departmentIds = String(req.query.departmentId || '').split(',').map((v) => parseInt(v)).filter((n) => !Number.isNaN(n))
  const report = await buildStaffReport(req.params.type, { orgId, departmentIds, year })
  if (req.query.format !== 'xlsx') return res.json(report)
  const org = (await query('SELECT name FROM organizations WHERE id = $1', [orgId])).rows[0]
  const depts = departmentIds.length ? (await query('SELECT name FROM departments WHERE id = ANY($1::int[]) ORDER BY name', [departmentIds])).rows.map((d) => d.name) : []
  const filters = [STAFF_YEARLY.includes(req.params.type) && `Год: ${year}`, `Отделы: ${depts.length ? depts.join(', ') : 'все'}`].filter(Boolean).join('   •   ')
  return sendReportXlsx(res, report, `staff-${req.params.type}-${year}`, { organization: org?.name, filters })
}))

async function sendEmployeesXlsx(res, rows, withBalance) {
  const STATUS = { active: 'Активен', inactive: 'Деактивирован', on_leave: 'В отпуске' }
  const ORG_ROLE = { employee: 'Работник', manager: 'Руководитель', hr: 'HR', admin: 'Администратор' }
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Сотрудники')
  sheet.columns = [
    { header: 'ФИО', key: 'name', width: 36 },
    { header: 'Email', key: 'email', width: 30 },
    { header: 'Должность', key: 'position', width: 30 },
    { header: 'Отдел', key: 'department', width: 30 },
    { header: 'Руководитель', key: 'manager', width: 30 },
    { header: 'Роль', key: 'role', width: 16 },
    { header: 'Статус', key: 'status', width: 16 },
    { header: 'Телефон', key: 'phone', width: 18 },
    { header: 'Дата найма', key: 'hire', width: 14 },
    { header: 'Теги', key: 'tags', width: 30 },
    ...(withBalance ? [
      { header: 'Дней всего', key: 'total', width: 12 },
      { header: 'Использовано', key: 'used', width: 14 },
      { header: 'Доступно', key: 'available', width: 12 },
    ] : []),
  ]
  for (const u of rows) {
    sheet.addRow({
      name: [u.last_name, u.first_name, u.middle_name].filter(Boolean).join(' '),
      email: u.email,
      position: u.position || '',
      department: u.department_name || '',
      manager: u.manager_name || '',
      role: ORG_ROLE[u.org_role] || u.org_role || '',
      status: u.org_is_active === false ? 'Отключён в организации' : STATUS[u.status] || u.status,
      phone: u.phone || '',
      hire: u.hire_date || '',
      tags: (u.skills || []).join(', '),
      total: u.total_days ?? '',
      used: u.used_days ?? '',
      available: u.available_days ?? '',
    })
  }
  sheet.getRow(1).font = { bold: true }
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columns.length } }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="employees-${new Date().toISOString().slice(0, 10)}.xlsx"`)
  await workbook.xlsx.write(res)
  res.end()
}

router.get('/search', authenticateToken, async (req, res) => {
  try {
    const { departmentId, q, tagId, orgRole, position, status, orgIsActive, includeInactive, year } = req.query
    const page = req.query.page ? Math.max(1, parseInt(req.query.page) || 1) : null
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20))

    const parseList = (raw) => String(raw || '').split(',').map((s) => s.trim()).filter(Boolean)

    const params = []
    const orgJoin = req.org ? 'JOIN user_organizations uo ON u.id = uo.user_id' : ''
    let orgWhere = ''
    if (req.org) {
      params.push(currentOrgId(req))
      orgWhere = ` AND uo.org_id = $${params.length}`
      const orgIsActiveVals = parseList(orgIsActive).map((v) => v === 'true')
      if (orgIsActiveVals.length > 0) {
        params.push(orgIsActiveVals)
        orgWhere += ` AND (uo.is_active AND u.status <> 'inactive') = ANY($${params.length}::bool[])`
      } else if (includeInactive !== 'true') {
        orgWhere += ' AND uo.is_active = true'
      }
    }
    if (includeInactive !== 'true' && parseList(orgIsActive).length === 0 && parseList(status).length === 0) {
      orgWhere += " AND u.status <> 'inactive'"
    }

    let balanceJoin = ''
    if (year) {
      params.push(parseInt(year))
      const yearIdx = params.length
      let balOrgClause = ''
      if (req.org) {
        params.push(currentOrgId(req))
        balOrgClause = ` AND vb.organization_id = $${params.length}`
      }
      if (!req.org) {
        balOrgClause = ` AND vb.organization_id = (
          SELECT membership.org_id FROM user_organizations membership
          JOIN organizations organization ON organization.id = membership.org_id
          WHERE membership.user_id = u.id AND membership.is_active = true AND organization.is_active = true
          ORDER BY membership.is_primary DESC NULLS LAST, membership.org_id
          LIMIT 1
        )`
      }
      balanceJoin = `LEFT JOIN vacation_balances vb ON vb.user_id = u.id AND vb.year = $${yearIdx}${balOrgClause}`
    }

    let sql = `
      SELECT
        u.id,
        u.email,
        u.first_name,
        u.last_name,
        u.middle_name,
        u.second_name,
        u.position,
        ${req.org ? 'uo.department_id' : 'u.department_id'} as department_id,
        d.name as department_name,
        u.phone,
        u.hire_date,
        u.status,
        u.role,
        u.manager_id,
        u.avatar,
        u.office,
        u.cabinet,
        ${req.org ? 'uo.org_role,' : 'NULL as org_role,'}
        ${req.org ? 'uo.is_active as org_is_active,' : 'NULL as org_is_active,'}
        m.last_name || ' ' || m.first_name || COALESCE(' ' || NULLIF(m.middle_name, ''), '') as manager_name,
        COALESCE(
          (SELECT json_agg(sd.name ORDER BY sd.name)
           FROM user_skills us JOIN skills_dictionary sd ON us.skill_id = sd.id
           WHERE us.user_id = u.id),
          '[]'
        ) as skills,
        COALESCE(
          (SELECT json_agg(json_build_object('id', sd.id, 'name', sd.name) ORDER BY sd.name)
           FROM user_skills us JOIN skills_dictionary sd ON us.skill_id = sd.id
           WHERE us.user_id = u.id),
          '[]'
        ) as tags
        ${year ? ', vb.total_days, vb.used_days, vb.reserved_days, vb.available_days' : ''}
      FROM users u
      ${orgJoin}
      LEFT JOIN departments d ON ${req.org ? 'uo.department_id' : 'u.department_id'} = d.id
      LEFT JOIN users m ON u.manager_id = m.id
      ${balanceJoin}
      WHERE 1=1${orgWhere} ${excludeTest(req, "u")}
    `

    const departmentIds = parseList(departmentId).map((v) => parseInt(v)).filter((n) => !Number.isNaN(n))
    if (departmentIds.length > 0) {
      sql += req.org
        ? ` AND uo.department_id = ANY($${params.length + 1}::int[])`
        : ` AND (u.department_id = ANY($${params.length + 1}::int[]) OR EXISTS (
            SELECT 1 FROM user_organizations membership
            JOIN organizations organization ON organization.id = membership.org_id
            WHERE membership.user_id = u.id AND membership.is_active = true AND organization.is_active = true
              AND membership.department_id = ANY($${params.length + 1}::int[])
          ))`
      params.push(departmentIds)
    }

    const tagIds = parseList(tagId).map((v) => parseInt(v)).filter((n) => !Number.isNaN(n))
    if (tagIds.length > 0) {
      sql += ` AND EXISTS (SELECT 1 FROM user_skills utf WHERE utf.user_id = u.id AND utf.skill_id = ANY($${params.length + 1}::int[]))`
      params.push(tagIds)
    }

    if (orgRole && req.org) {
      sql += ` AND uo.org_role = $${params.length + 1}`
      params.push(orgRole)
    }

    const positions = parseList(position)
    if (positions.length > 0) {
      sql += ` AND u.position = ANY($${params.length + 1}::text[])`
      params.push(positions)
    }

    const userIdFilter = parseInt(req.query.userId)
    if (!Number.isNaN(userIdFilter)) {
      sql += ` AND u.id = $${params.length + 1}`
      params.push(userIdFilter)
    }

    const statuses = parseList(status)
    if (statuses.length > 0) {
      sql += ` AND u.status::text = ANY($${params.length + 1}::text[])`
      params.push(statuses)
    }

    const patterns = wordPrefixPatterns(q)
    let orderBy = ' ORDER BY u.last_name, u.first_name, u.id'
    if (patterns.length > 0) {
      for (const pattern of patterns) {
        params.push(pattern)
        const idx = params.length
        sql += ` AND (u.last_name ~* $${idx} OR u.first_name ~* $${idx} OR u.middle_name ~* $${idx} OR u.second_name ~* $${idx} OR u.position ~* $${idx} OR u.email ~* $${idx} OR EXISTS (
          SELECT 1 FROM user_skills us2 JOIN skills_dictionary sd2 ON us2.skill_id = sd2.id
          WHERE us2.user_id = u.id AND sd2.name ~* $${idx}
        ) OR EXISTS (
          SELECT 1 FROM user_organizations membership
          JOIN organizations organization ON organization.id = membership.org_id
          WHERE membership.user_id = u.id AND membership.is_active = true AND organization.is_active = true
            ${req.org ? 'AND membership.org_id = uo.org_id' : ''}
            AND organization.name ~* $${idx}
        ))`
      }
      params.push(phrasePrefixPattern(q))
      orderBy = ` ORDER BY EXISTS (
        SELECT 1 FROM user_skills us3 JOIN skills_dictionary sd3 ON us3.skill_id = sd3.id
        WHERE us3.user_id = u.id AND sd3.name ~* $${params.length}
      ) DESC, u.last_name, u.first_name, u.id`
    }

    if (page === null) {
      sql += orderBy
      const result = await query(sql, params)
      if (req.query.format === 'xlsx') {
        if (!(await hasPermission(req, 'users:edit'))) return res.status(403).json({ error: 'Недостаточно прав для этого действия' })
        return sendEmployeesXlsx(res, result.rows, !!year)
      }
      return res.json(result.rows)
    }

    const countParams = patterns.length > 0 ? params.slice(0, -1) : params
    const countResult = await query(`SELECT COUNT(*) FROM (${sql}) t`, countParams)
    const total = parseInt(countResult.rows[0].count)

    sql += orderBy
    params.push(limit, (page - 1) * limit)
    sql += ` LIMIT $${params.length - 1} OFFSET $${params.length}`

    const result = await query(sql, params)
    res.json({ data: result.rows, total, page, limit })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error searching users:', error)
    res.status(500).json({ error: 'Failed to search users' })
  }
})

// Get all users (for managers/hr/employees)
/**
 * @swagger
 * /users:
 *   get:
 *     tags: [Users]
 *     summary: Получить список всех работников
 *     description: 'Доступно для ролей: employee, manager, hr, admin'
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: departmentId
 *         schema: { type: integer }
 *         description: Фильтр по отделу
 *     responses:
 *       200:
 *         description: Список работников
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items: { $ref: '#/components/schemas/User' }
 *       403:
 *         description: Доступ запрещён
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Error' }
 */
router.get('/', authenticateToken, requirePermission('users:view'), async (req, res) => {
  try {
    const { departmentId } = req.query
    
    const params = []
    const orgJoin = req.org ? 'JOIN user_organizations uo ON u.id = uo.user_id' : ''
    let orgWhere = ''
    if (req.org) {
      orgWhere = ` AND uo.org_id = $${params.length + 1}`
      params.push(currentOrgId(req))
    }

    let sql = `
      SELECT 
        u.id,
        u.email,
        u.first_name,
        u.last_name,
        u.middle_name,
        u.second_name,
        u.position,
        u.department_id,
        d.name as department_name,
        u.phone,
        u.hire_date,
        u.status,
        u.role,
        u.manager_id,
        u.avatar,
        m.last_name || ' ' || m.first_name || COALESCE(' ' || NULLIF(m.middle_name, ''), '') as manager_name,
        COALESCE(
          (SELECT json_agg(sd.name ORDER BY sd.name)
           FROM user_skills us JOIN skills_dictionary sd ON us.skill_id = sd.id
           WHERE us.user_id = u.id),
          '[]'
        ) as skills
      FROM users u
      ${orgJoin}
      LEFT JOIN departments d ON u.department_id = d.id
      LEFT JOIN users m ON u.manager_id = m.id
      WHERE u.status <> 'inactive'${orgWhere} ${excludeTest(req, "u")}
    `

    if (departmentId) {
      sql += ' AND u.department_id = $' + (params.length + 1)
      params.push(departmentId)
    }

    sql += ' ORDER BY u.last_name, u.first_name'

    const result = await query(sql, params)
    res.json(result.rows)
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error fetching users:', error)
    res.status(500).json({ error: 'Failed to fetch users' })
  }
})

/**
 * @swagger
 * /users/system-roles:
 *   get:
 *     tags: [Users]
 *     summary: Список системных ролей (для HR/admin выбора роли сотрудника)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Список ролей (id, name)
 */
router.get('/system-roles', authenticateToken, requirePermission('users:edit'), async (req, res) => {
  try {
    const result = await query('SELECT id, name FROM roles ORDER BY name')
    res.json(result.rows)
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error fetching system roles:', error)
    res.status(500).json({ error: 'Failed to fetch system roles' })
  }
})

/**
 * @swagger
 * /users/bulk-status:
 *   put:
 *     tags: [Users]
 *     summary: Массовое изменение статуса пользователей (HR/admin)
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
router.put('/bulk-status', authenticateToken, requirePermission('users:edit'), async (req, res) => {
  try {
    const { userIds, status } = req.body
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({ error: 'Выберите хотя бы одного пользователя' })
    }
    if (!['active', 'inactive', 'on_leave'].includes(status)) {
      return res.status(400).json({ error: 'Недопустимый статус' })
    }

    const result = await query('UPDATE users SET status = $1 WHERE id = ANY($2)', [status, userIds])
    if (status === 'inactive') {
      for (const userId of userIds) await revokeAllUserSessions(userId)
    }

    if (result.rowCount > 0) {
      const guids = await query('SELECT keycloak_guid FROM users WHERE id = ANY($1) AND keycloak_guid IS NOT NULL', [userIds])
      for (const row of guids.rows) {
        await setKcUserEnabled(row.keycloak_guid, status !== 'inactive').catch(() => {})
      }
    }

    res.json({ success: true, updated: result.rowCount })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error bulk-updating status:', error)
    res.status(500).json({ error: 'Failed to update status' })
  }
})

/**
 * @swagger
 * /users/bulk-role:
 *   put:
 *     tags: [Users]
 *     summary: Массовое изменение роли пользователей (HR/admin). HR не может назначить admin/superadmin/director.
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
router.put('/bulk-role', authenticateToken, requirePermission('users:manage_roles'), async (req, res) => {
  try {
    const { userIds, role } = req.body
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({ error: 'Выберите хотя бы одного пользователя' })
    }
    if (!role?.trim()) {
      return res.status(400).json({ error: 'Роль обязательна' })
    }

    const isElevatedCaller = req.user.role === 'admin' || req.user.role === 'superadmin' || req.org?.org_role === 'admin'
    if (!isElevatedCaller && ELEVATED_ROLES.includes(role.trim())) {
      return res.status(403).json({ error: 'HR не может назначать эту роль' })
    }

    const roleCheck = await query('SELECT id FROM roles WHERE name = $1', [role.trim()])
    if (roleCheck.rows.length === 0) {
      return res.status(400).json({ error: 'Роль не найдена' })
    }

    const result = await query('UPDATE users SET role = $1 WHERE id = ANY($2)', [role.trim(), userIds])

    if (result.rowCount > 0) {
      const guids = await query('SELECT keycloak_guid FROM users WHERE id = ANY($1) AND keycloak_guid IS NOT NULL', [userIds])
      for (const row of guids.rows) {
        await updateKcUserRole(row.keycloak_guid, role.trim()).catch(() => {})
      }
    }

    res.json({ success: true, updated: result.rowCount })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error bulk-updating role:', error)
    res.status(500).json({ error: 'Failed to update role' })
  }
})

/**
 * @swagger
 * /users/bulk-position:
 *   put:
 *     tags: [Users]
 *     summary: Массовое изменение должности (HR/admin)
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userIds, position]
 *             properties:
 *               userIds: { type: array, items: { type: integer } }
 *               position: { type: string }
 *     responses:
 *       200:
 *         description: Должности обновлены
 */
router.put('/bulk-position', authenticateToken, requirePermission('users:edit'), asyncHandler(async (req, res) => {
  const { userIds, position } = req.body
  const ids = Array.isArray(userIds) ? [...new Set(userIds.map(Number).filter(Number.isInteger))] : []
  if (ids.length === 0) throw new ValidationError('Выберите хотя бы одного пользователя')
  const value = typeof position === 'string' ? position.trim() : ''
  if (!value) throw new ValidationError('Укажите должность')
  if (value.length > 255) throw new ValidationError('Слишком длинное название должности')

  if (req.org) {
    const members = await query('SELECT user_id FROM user_organizations WHERE org_id = $1 AND user_id = ANY($2)', [currentOrgId(req), ids])
    if (members.rows.length !== ids.length) throw new ValidationError('Некоторые сотрудники не состоят в этом учреждении')
  }

  const result = await query('UPDATE users SET position = $1 WHERE id = ANY($2)', [value, ids])
  res.json({ success: true, updated: result.rowCount })
}))

// Upload current user avatar
/**
 * @swagger
 * /users/me/avatar:
 *   post:
 *     tags: [Users]
 *     summary: Загрузить аватар
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               avatar:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Аватар загружен
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 avatar: { type: string }
 */
router.post('/me/avatar', authenticateToken, uploadAvatar.single('avatar'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Файл не загружен' })
    }

    const userId = req.user.id
    const ext = req.file.mimetype.split('/')[1].replace('jpeg', 'jpg')
    const key = `avatars/${userId}/${Date.now()}.${ext}`

    await uploadToS3(req.file, key)
    const avatarUrl = getS3FileUrl(key)

    await query('UPDATE users SET avatar = $1 WHERE id = $2', [avatarUrl, userId])

    res.json({ avatar: avatarUrl })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error uploading avatar:', error)
    res.status(500).json({ error: 'Не удалось загрузить фото' })
  }
})

// Reset current user's avatar
/**
 * @swagger
 * /users/me/avatar:
 *   delete:
 *     tags: [Users]
 *     summary: Сбросить свой аватар
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Аватар сброшен
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 avatar: { type: 'null' }
 */
router.delete('/me/avatar', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id
    const existing = await query('SELECT avatar FROM users WHERE id = $1', [userId])
    const oldKey = s3KeyFromAvatarUrl(existing.rows[0]?.avatar)
    if (oldKey) {
      await deleteFromS3(oldKey).catch(() => {})
    }

    await query('UPDATE users SET avatar = NULL WHERE id = $1', [userId])

    res.json({ avatar: null })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error resetting avatar:', error)
    res.status(500).json({ error: 'Не удалось сбросить аватар' })
  }
})

/**
 * @swagger
 * /users/{id}/name-genitive:
 *   get:
 *     tags: [Users]
 *     summary: ФИО в родительном падеже для документов (сохранённое или автоматическая подсказка); id = me — свои. Чужие — с правом правки профиля (hr/admin). Query lastName/firstName/middleName — посчитать подсказку для несохранённого ФИО
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: '{ saved, nominative, genitive, suggestion } — каждое { lastName, firstName, middleName }'
 *   put:
 *     tags: [Users]
 *     summary: 'Сохранить ФИО в родительном падеже ({ reset: true } — вернуть автоматическое)'
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [lastName, firstName]
 *             properties:
 *               lastName: { type: string }
 *               firstName: { type: string }
 *               middleName: { type: string }
 *               reset: { type: boolean }
 */
function nameGenitiveTarget(req) {
  const targetId = req.params.id === undefined ? req.user.id : parseInt(req.params.id, 10)
  if (!Number.isInteger(targetId)) throw new ValidationError('Некорректный id')
  if (!checkProfileEditAccess(req, targetId)) throw new ForbiddenError()
  return targetId
}

const getNameGenitive = asyncHandler(async (req, res) => {
  const u = (await query('SELECT first_name, last_name, middle_name, gender, name_genitive FROM users WHERE id = $1', [nameGenitiveTarget(req)])).rows[0]
  if (!u) throw new NotFoundError('Пользователь не найден')
  const override = (key, fallback) => (typeof req.query[key] === 'string' ? req.query[key].trim().slice(0, 100) : fallback || '')
  const nominative = {
    lastName: override('lastName', u.last_name), firstName: override('firstName', u.first_name), middleName: override('middleName', u.middle_name),
  }
  const suggestion = suggestGenitive({ ...nominative, gender: u.gender })
  res.json({ saved: !!u.name_genitive, nominative, genitive: u.name_genitive || suggestion, suggestion })
})

const putNameGenitive = asyncHandler(async (req, res) => {
  const targetId = nameGenitiveTarget(req)
  if (req.body?.reset === true) {
    await query('UPDATE users SET name_genitive = NULL WHERE id = $1', [targetId])
    return res.json({ saved: false })
  }
  const value = Object.fromEntries(['lastName', 'firstName', 'middleName'].map((k) => [k, String(req.body?.[k] ?? '').trim().slice(0, 100)]))
  if (!value.lastName || !value.firstName) throw new ValidationError('Укажите фамилию и имя в родительном падеже')
  await query('UPDATE users SET name_genitive = $1 WHERE id = $2', [value, targetId])
  res.json({ saved: true, genitive: value })
})

/**
 * @swagger
 * /users/me/document-preferences:
 *   get:
 *     tags: [Users]
 *     summary: Личные настройки формирования заявлений
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: '{ hide_department_in_documents }'
 *   put:
 *     tags: [Users]
 *     summary: Изменить личные настройки формирования заявлений
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               hide_department_in_documents: { type: boolean }
 */
router.get('/me/document-preferences', authenticateToken, asyncHandler(async (req, res) => {
  const row = (await query('SELECT hide_department_in_documents FROM users WHERE id = $1', [req.user.id])).rows[0]
  res.json({ hide_department_in_documents: !!row?.hide_department_in_documents })
}))

router.put('/me/document-preferences', authenticateToken, asyncHandler(async (req, res) => {
  const value = req.body?.hide_department_in_documents
  if (typeof value !== 'boolean') throw new ValidationError('Некорректное значение')
  await query('UPDATE users SET hide_department_in_documents = $2 WHERE id = $1', [req.user.id, value])
  res.json({ hide_department_in_documents: value })
}))

const UI_THEME_COOKIE_MAX_AGE = 365 * 24 * 60 * 60 * 1000

function sendUiTheme(req, res, resolved) {
  res.cookie('ui_theme', resolved.effective, {
    httpOnly: false,
    secure: req.protocol === 'https',
    sameSite: 'lax',
    path: '/',
    maxAge: UI_THEME_COOKIE_MAX_AGE,
  })
  res.json(resolved)
}

/**
 * @swagger
 * /users/me/ui-theme:
 *   get:
 *     tags: [Users]
 *     summary: Личная тема оформления и итоговая тема с учётом организации и глобальной настройки
 *     description: 'Порядок применения: личная, затем тема организации (module_overrides модуля appearance), затем глобальная (modules), затем системная. В ответе ставится читаемая браузером cookie ui_theme со значением effective для первой отрисовки страницы'
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Тема оформления пользователя
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/UiTheme'
 *       401:
 *         description: Требуется авторизация
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *   put:
 *     tags: [Users]
 *     summary: Установить личную тему оформления; null или пустая строка — наследовать тему организации
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ui_theme]
 *             properties:
 *               ui_theme:
 *                 type: string
 *                 nullable: true
 *                 description: 'Id темы из каталога GET /appearance (themes) либо null'
 *                 example: graphite
 *     responses:
 *       200:
 *         description: 'Тема после сохранения; cookie ui_theme обновлена'
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/UiTheme'
 *       400:
 *         description: 'Неизвестная тема или некорректный тип значения'
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         description: Требуется авторизация
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.get('/me/ui-theme', authenticateToken, asyncHandler(async (req, res) => {
  sendUiTheme(req, res, await getUserUiTheme(req.user.id, currentOrgId(req)))
}))

router.put('/me/ui-theme', authenticateToken, asyncHandler(async (req, res) => {
  const raw = req.body?.ui_theme
  if (raw !== null && typeof raw !== 'string') throw new ValidationError('Некорректная тема оформления')
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value && !isUiThemeId(value)) throw new ValidationError('Неизвестная тема оформления')
  await query('UPDATE users SET ui_theme = $2 WHERE id = $1', [req.user.id, value || null])
  sendUiTheme(req, res, await getUserUiTheme(req.user.id, currentOrgId(req)))
}))

router.get('/me/name-genitive', authenticateToken, getNameGenitive)
router.put('/me/name-genitive', authenticateToken, putNameGenitive)
router.get('/:id/name-genitive', authenticateToken, getNameGenitive)
router.put('/:id/name-genitive', authenticateToken, putNameGenitive)

/**
 * @swagger
 * /users/colleagues:
 *   get:
 *     tags: [Users]
 *     summary: Работники для раздела «Работники», сгруппированные по отделам
 *     description: 'Свой отдел — всегда; плюс работники по родительским связям иерархии с включённой видимостью: «Родитель видит работников подчинённых» (emp_parent_sees_child) и «Работники родителя видны подчинённым» (emp_child_sees_parent) — для связей отдел→отдел, куратор→отдел и руководитель→работник'
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: '{ groups: [{ departmentId, departmentName, isOwn, employees: [...] }] }'
 */
router.get('/colleagues', authenticateToken, async (req, res) => {
  try {
    const me = (await query('SELECT id, department_id FROM users WHERE id = $1', [req.user.id])).rows[0]
    const params = []
    const orgJoin = req.org ? 'JOIN user_organizations uo ON u.id = uo.user_id' : ''
    let orgWhere = ''
    if (req.org) {
      params.push(currentOrgId(req))
      orgWhere = ` AND uo.org_id = $${params.length}`
    }
    const visibleIds = await getVisibleColleagueIds(req.user.id)
    params.push(visibleIds)
    const result = await query(
      `SELECT u.id, u.email, u.first_name, u.last_name, u.middle_name, u.position, u.department_id,
              d.name AS department_name, u.phone, u.status, u.role, u.avatar, u.gender
       FROM users u
       ${orgJoin}
       LEFT JOIN departments d ON u.department_id = d.id
       WHERE u.id = ANY($${params.length}::int[])
         ${orgWhere} ${excludeTest(req, 'u')}
       ORDER BY d.name NULLS LAST, u.last_name, u.first_name`,
      params
    )

    const groups = new Map()
    for (const row of result.rows) {
      const key = row.department_id ?? 'none'
      if (!groups.has(key)) {
        groups.set(key, {
          departmentId: row.department_id === null ? null : String(row.department_id),
          departmentName: row.department_name || 'Без отдела',
          isOwn: me?.department_id != null && row.department_id === me.department_id,
          employees: [],
        })
      }
      groups.get(key).employees.push(row)
    }
    const list = [...groups.values()].sort((a, b) => Number(b.isOwn) - Number(a.isOwn))
    res.json({ groups: list })
  } catch (error) {
    res.locals.errorCause = error
    res.status(500).json({ error: 'Не удалось загрузить список работников' })
  }
})

// Get user by id
/**
 * @swagger
 * /users/{id}:
 *   get:
 *     tags: [Users]
 *     summary: Получить профиль пользователя
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Профиль пользователя
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/User'
 *                 - type: object
 *                   properties:
 *                     subordinates: { type: array, items: { $ref: '#/components/schemas/User' } }
 *                     skills: { type: array, items: { type: string } }
 *                     projects: { type: array, items: { $ref: '#/components/schemas/Project' } }
 *                     organizations:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id: { type: integer }
 *                           name: { type: string }
 *                           org_role: { type: string }
 *                           department_name: { type: string }
 *                           is_primary: { type: boolean }
 *                           is_active: { type: boolean }
 *       403:
 *         description: Доступ запрещён (работник видит только свой профиль)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Error' }
 *       404:
 *         description: Пользователь не найден
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Error' }
 */
/**
 * @swagger
 * /users/{id}/technical:
 *   get:
 *     tags: [Users]
 *     summary: Служебная информация о работнике (учётная запись, Keycloak, последний вход)
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: '{ id, email, keycloak_guid, ldap_dn, created_at, updated_at, last_seen_at, locked_until, failed_login_count, logins_count, last_login: { at, ip, method } | null, keycloak_login: { at, claims, applied } | null }'
 */
router.get('/:id/technical', authenticateToken, requirePermission('users:edit'), asyncHandler(async (req, res) => {
  const targetId = parseInt(req.params.id, 10)
  if (!(await checkProfileAccess(req, targetId))) throw new ForbiddenError('Нет доступа к профилю этого работника')
  const user = (await query(
    `SELECT id, email, keycloak_guid, ldap_dn, created_at, updated_at, last_seen_at, locked_until, failed_login_count
     FROM users WHERE id = $1`,
    [targetId]
  )).rows[0]
  if (!user) throw new NotFoundError('Работник не найден')
  const logins = (await query(
    `SELECT created_at, ip_address, details, COUNT(*) OVER ()::int AS total
     FROM audit_log WHERE user_id = $1 AND action = 'login'
     ORDER BY created_at DESC LIMIT 1`,
    [targetId]
  )).rows[0]
  const lastKc = (await query(
    `SELECT created_at, details FROM audit_log
     WHERE user_id = $1 AND action = 'login' AND details->>'method' = 'keycloak'
     ORDER BY created_at DESC LIMIT 1`,
    [targetId]
  )).rows[0]
  const ldapDn = user.ldap_dn ?? extractLdapDn(lastKc?.details?.keycloak) ?? (await getKcUserLdapDn(user.keycloak_guid))
  res.json({
    ...user,
    ldap_dn: ldapDn,
    logins_count: logins?.total ?? 0,
    last_login: logins ? { at: logins.created_at, ip: logins.ip_address, method: logins.details?.method ?? null } : null,
    keycloak_login: lastKc ? { at: lastKc.created_at, claims: lastKc.details?.keycloak ?? {}, applied: lastKc.details?.applied ?? null } : null,
  })
}))

router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params
    const targetId = parseInt(id)

    if (!(await checkProfileAccess(req, targetId))) {
      return res.status(403).json({ error: 'Нет доступа к профилю этого работника' })
    }

    const result = await query(
      `SELECT
        u.id,
        u.email,
        u.first_name,
        u.last_name,
        u.middle_name,
        u.second_name,
        u.position,
        u.department_id,
        d.name as department_name,
        uo.org_id as organization_id,
        o.name as organization_name,
        u.phone,
        u.birth_date,
        u.hire_date,
        u.status,
        u.role,
        u.manager_id,
        u.responsibility_area,
        u.avatar,
        u.office,
        u.cabinet,
        m.last_name || ' ' || m.first_name || COALESCE(' ' || NULLIF(m.middle_name, ''), '') as manager_name,
        vb.total_days,
        vb.used_days,
        vb.available_days,
        vb.reserved_days
      FROM users u
      LEFT JOIN departments d ON u.department_id = d.id
      LEFT JOIN user_organizations uo ON uo.user_id = u.id AND uo.is_active = true AND uo.is_primary = true
      LEFT JOIN organizations o ON uo.org_id = o.id
      LEFT JOIN users m ON u.manager_id = m.id
      LEFT JOIN vacation_balances vb ON vb.user_id = u.id
      WHERE u.id = $1`,
      [id]
    )

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' })
    }

    const user = result.rows[0]

    // Get subordinates if manager
    let subordinates = []
    if (user.role === 'manager' || user.role === 'hr' || user.role === 'admin') {
      const subordinatesResult = await query(
        "SELECT id, first_name, last_name FROM users WHERE manager_id = $1 AND status <> 'inactive'",
        [id]
      )
      subordinates = subordinatesResult.rows
    }

    // Get skills
    const skillsResult = await query(
      'SELECT sd.name FROM skills_dictionary sd JOIN user_skills us ON sd.id = us.skill_id WHERE us.user_id = $1 ORDER BY sd.name',
      [id]
    )
    const skills = skillsResult.rows.map(row => row.name)

    // Get projects from company_projects
    const projectsResult = await query(
      `SELECT
         p.id,
         p.name,
         p.full_name,
         p.status,
         p.start_date,
         p.end_date,
         m.role,
         m.description,
         m.joined_at
       FROM company_project_members m
       JOIN company_projects p ON m.project_id = p.id
       WHERE m.user_id = $1
       ORDER BY p.created_at DESC`,
      [id]
    )
    const projects = projectsResult.rows.map(row => ({
      id: row.id.toString(),
      name: row.name,
      role: row.role,
      status: row.status,
      startDate: row.start_date,
      endDate: row.end_date,
      description: row.description,
      joined_at: row.joined_at,
    }))

    const orgsResult = await query(
      `SELECT
        uo.org_id as id,
        o.name,
        uo.org_role,
        d.name as department_name,
        uo.is_primary,
        uo.is_active
      FROM user_organizations uo
      JOIN organizations o ON uo.org_id = o.id
      LEFT JOIN departments d ON uo.department_id = d.id
      WHERE uo.user_id = $1 AND uo.is_active = true
      ORDER BY uo.is_primary DESC, o.name`,
      [id]
    )

    res.json({
      ...user,
      organizations: orgsResult.rows,
      subordinates,
      skills,
      projects,
    })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error fetching user:', error)
    res.status(500).json({ error: 'Failed to fetch user' })
  }
})

/**
 * @swagger
 * /users/{id}/primary-org:
 *   patch:
 *     tags: [Users]
 *     summary: Изменить основную организацию работника
 *     description: 'Доступно для ролей: admin, hr'
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [orgId]
 *             properties:
 *               orgId: { type: integer }
 *     responses:
 *       200:
 *         description: Основная организация обновлена
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok: { type: boolean }
 *       400:
 *         description: orgId обязателен
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Error' }
 *       404:
 *         description: 'Организация не найдена или не привязана к работнику'
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Error' }
 */
router.patch('/:id/primary-org', authenticateToken, requirePermission('users:edit'), async (req, res) => {
  try {
    const userId = parseInt(req.params.id)
    const orgId = parseInt(req.body.orgId)

    if (!orgId) {
      return res.status(400).json({ error: 'orgId обязателен' })
    }

    const membership = await query(
      'SELECT 1 FROM user_organizations WHERE user_id = $1 AND org_id = $2 AND is_active = true',
      [userId, orgId]
    )
    if (membership.rows.length === 0) {
      return res.status(404).json({ error: 'Организация не найдена или не привязана к работнику' })
    }

    await query(
      'UPDATE user_organizations SET is_primary = false WHERE user_id = $1 AND is_primary = true',
      [userId]
    )
    await query(
      'UPDATE user_organizations SET is_primary = true WHERE user_id = $1 AND org_id = $2 AND is_active = true',
      [userId, orgId]
    )

    res.json({ ok: true })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error setting primary organization:', error)
    res.status(500).json({ error: 'Не удалось изменить основную организацию' })
  }
})

// Add skill to user
/**
 * @swagger
 * /users/{id}/skills:
 *   post:
 *     tags: [Users]
 *     summary: Добавить тег пользователю
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [skill]
 *             properties:
 *               skill: { type: string }
 *     responses:
 *       200:
 *         description: Тег добавлен
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 skills: { type: array, items: { type: string } }
 */
router.post('/:id/skills', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params
    const { skill } = req.body

    if (!checkProfileEditAccess(req, parseInt(id))) {
      return res.status(403).json({ error: 'Forbidden' })
    }

    if (!skill || typeof skill !== 'string' || skill.trim().length === 0) {
      return res.status(400).json({ error: 'Skill name is required' })
    }

    const skillName = skill.trim()

    // Check if skill exists in dictionary, if not create it
    const skillLookupQuery = orgScopedQuery('SELECT id FROM skills_dictionary WHERE name = $1', [skillName], req)
    const skillResult = await query(skillLookupQuery.text, skillLookupQuery.values)

    let skillId
    if (skillResult.rows.length === 0) {
      const insertResult = await query(
        'INSERT INTO skills_dictionary (name, organization_id) VALUES ($1, $2) RETURNING id',
        [skillName, currentOrgId(req)]
      )
      skillId = insertResult.rows[0].id
    } else {
      skillId = skillResult.rows[0].id
    }

    // Link user to skill
    await query(
      'INSERT INTO user_skills (user_id, skill_id) VALUES ($1, $2) ON CONFLICT (user_id, skill_id) DO NOTHING',
      [id, skillId]
    )

    // Get updated skills list
    const skillsResult = await query(
      'SELECT sd.name FROM skills_dictionary sd JOIN user_skills us ON sd.id = us.skill_id WHERE us.user_id = $1 ORDER BY sd.name',
      [id]
    )
    const skills = skillsResult.rows.map(row => row.name)

    res.json({ skills })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error adding skill:', error)
    res.status(500).json({ error: 'Failed to add skill' })
  }
})

// Remove skill from user
/**
 * @swagger
 * /users/{id}/skills:
 *   delete:
 *     tags: [Users]
 *     summary: Удалить тег у пользователя
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [skill]
 *             properties:
 *               skill: { type: string }
 *     responses:
 *       200:
 *         description: Тег удалён
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 skills: { type: array, items: { type: string } }
 */
router.delete('/:id/skills', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params
    const { skill } = req.body

    if (!checkProfileEditAccess(req, parseInt(id))) {
      return res.status(403).json({ error: 'Forbidden' })
    }

    if (!skill || typeof skill !== 'string' || skill.trim().length === 0) {
      return res.status(400).json({ error: 'Skill name is required' })
    }

    // Delete only the user-skill link, NOT the skill itself
    await query(
      'DELETE FROM user_skills WHERE user_id = $1 AND skill_id = (SELECT id FROM skills_dictionary WHERE name = $2)',
      [id, skill.trim()]
    )

    // Get updated skills list
    const skillsResult = await query(
      'SELECT sd.name FROM skills_dictionary sd JOIN user_skills us ON sd.id = us.skill_id WHERE us.user_id = $1 ORDER BY sd.name',
      [id]
    )
    const skills = skillsResult.rows.map(row => row.name)

    res.json({ skills })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error removing skill:', error)
    res.status(500).json({ error: 'Failed to remove skill' })
  }
})

// Add project to user
/**
 * @swagger
 * /users/{id}/projects:
 *   post:
 *     tags: [Users]
 *     summary: Добавить проект в профиль
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, role]
 *             properties:
 *               name: { type: string }
 *               role: { type: string }
 *               status: { type: string }
 *               startDate: { type: string, format: date }
 *               endDate: { type: string, format: date }
 *               description: { type: string }
 *     responses:
 *       200:
 *         description: Проект добавлен
 */
router.post('/:id/projects', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params
    const { name, role, status, startDate, endDate, description } = req.body

    if (!(await checkProfileAccess(req, parseInt(id)))) {
      return res.status(403).json({ error: 'Forbidden' })
    }

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return res.status(400).json({ error: 'Project name is required' })
    }

    if (!role || typeof role !== 'string' || role.trim().length === 0) {
      return res.status(400).json({ error: 'Project role is required' })
    }

    const validStatuses = ['active', 'completed', 'paused']
    const projectStatus = status && validStatuses.includes(status) ? status : 'active'

    const result = await query(
      `INSERT INTO projects (user_id, name, role, status, start_date, end_date, description, organization_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, name, role, status, start_date, end_date, description`,
      [
        id,
        name.trim(),
        role.trim(),
        projectStatus,
        startDate || null,
        endDate || null,
        description ? description.trim() : null,
        currentOrgId(req),
      ]
    )

    const project = result.rows[0]

    res.json({
      id: project.id.toString(),
      name: project.name,
      role: project.role,
      status: project.status,
      startDate: project.start_date,
      endDate: project.end_date,
      description: project.description,
    })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error adding project:', error)
    res.status(500).json({ error: 'Failed to add project' })
  }
})

// Delete project
/**
 * @swagger
 * /users/{id}/projects/{projectId}:
 *   delete:
 *     tags: [Users]
 *     summary: Удалить проект из профиля
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: path
 *         name: projectId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Проект удалён
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 */
router.delete('/:id/projects/:projectId', authenticateToken, async (req, res) => {
  try {
    const { id, projectId } = req.params

    if (!(await checkProfileAccess(req, parseInt(id)))) {
      return res.status(403).json({ error: 'Forbidden' })
    }

    const deleteQuery = orgScopedQuery('DELETE FROM projects WHERE id = $1 AND user_id = $2', [projectId, id], req)
    await query(deleteQuery.text, deleteQuery.values)

    res.json({ success: true })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error deleting project:', error)
    res.status(500).json({ error: 'Failed to delete project' })
  }
})

// Update user profile
/**
 * @swagger
 * /users/{id}:
 *   put:
 *     tags: [Users]
 *     summary: Обновить профиль пользователя
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               first_name: { type: string }
 *               last_name: { type: string }
 *               middle_name: { type: string }
 *               second_name: { type: string, maxLength: 300, nullable: true, description: Полное альтернативное ФИО для сопоставления при импорте; пустое значение удаляет второе имя }
 *               phone: { type: string }
 *               responsibility_area: { type: string }
 *               office: { type: string, description: 'Офис (адрес)' }
 *               cabinet: { type: string, description: 'Кабинет/рабочее место' }
 *               position: { type: string }
 *               hire_date: { type: string, format: date, nullable: true }
 *               department_id: { type: integer, nullable: true }
 *               manager_id: { type: integer, nullable: true }
 *     responses:
 *       200:
 *         description: Профиль обновлён
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *       400:
 *         description: Некорректное второе имя, отдел или руководитель не найдены в текущей организации
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Error' }
 *       403:
 *         description: Доступ запрещён
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Error' }
 */
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params
    const targetId = parseInt(id)
    const { responsibility_area, phone, first_name, last_name, middle_name, second_name, office, cabinet, position, hire_date, department_id, manager_id } = req.body

    if (!checkProfileEditAccess(req, targetId)) {
      return res.status(403).json({ error: 'Forbidden' })
    }

    const updates = []
    const values = []
    let paramIndex = 1

    if (responsibility_area !== undefined && typeof responsibility_area === 'string') {
      updates.push(`responsibility_area = $${paramIndex++}`)
      values.push(responsibility_area.trim())
    }

    if (phone !== undefined && typeof phone === 'string') {
      updates.push(`phone = $${paramIndex++}`)
      values.push(phone.trim())
    }

    if (first_name !== undefined && typeof first_name === 'string' && first_name.trim()) {
      updates.push(`first_name = $${paramIndex++}`)
      values.push(first_name.trim())
    }

    if (last_name !== undefined && typeof last_name === 'string' && last_name.trim()) {
      updates.push(`last_name = $${paramIndex++}`)
      values.push(last_name.trim())
    }

    if (middle_name !== undefined && typeof middle_name === 'string') {
      updates.push(`middle_name = $${paramIndex++}`)
      values.push(middle_name.trim())
    }

    if (second_name !== undefined) {
      if (second_name !== null && (typeof second_name !== 'string' || second_name.trim().length > 300)) {
        return res.status(400).json({ error: 'Второе имя должно быть строкой длиной до 300 символов', code: 'VALIDATION_ERROR' })
      }
      updates.push(`second_name = $${paramIndex++}`)
      values.push(second_name?.trim().replace(/\s+/gu, ' ') || null)
    }

    if (office !== undefined && typeof office === 'string') {
      updates.push(`office = $${paramIndex++}`)
      values.push(office.trim())
    }

    if (cabinet !== undefined && typeof cabinet === 'string') {
      updates.push(`cabinet = $${paramIndex++}`)
      values.push(cabinet.trim())
    }

    if (position !== undefined && typeof position === 'string') {
      updates.push(`position = $${paramIndex++}`)
      values.push(position.trim())
    }

    if (hire_date !== undefined) {
      updates.push(`hire_date = $${paramIndex++}`)
      values.push(hire_date || null)
    }

    if (department_id !== undefined) {
      if (department_id !== null) {
        const orgId = currentOrgId(req)
        const deptCheck = orgId
          ? await query('SELECT 1 FROM departments WHERE id = $1 AND organization_id = $2', [department_id, orgId])
          : await query('SELECT 1 FROM departments WHERE id = $1', [department_id])
        if (deptCheck.rows.length === 0) {
          return res.status(400).json({ error: 'Отдел не найден в текущей организации' })
        }
      }
      updates.push(`department_id = $${paramIndex++}`)
      values.push(department_id)
    }

    if (manager_id !== undefined) {
      if (manager_id !== null) {
        if (parseInt(manager_id) === targetId) {
          return res.status(400).json({ error: 'Работник не может быть руководителем самому себе' })
        }
        const orgId = currentOrgId(req)
        const managerCheck = orgId
          ? await query('SELECT 1 FROM user_organizations WHERE user_id = $1 AND org_id = $2 AND is_active = true', [manager_id, orgId])
          : await query('SELECT 1 FROM users WHERE id = $1', [manager_id])
        if (managerCheck.rows.length === 0) {
          return res.status(400).json({ error: 'Руководитель не найден в текущей организации' })
        }
      }
      updates.push(`manager_id = $${paramIndex++}`)
      values.push(manager_id)
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' })
    }

    values.push(id)

    const before = department_id !== undefined
      ? (await query('SELECT department_id FROM users WHERE id = $1', [id])).rows[0]
      : null

    await query(
      `UPDATE users SET ${updates.join(', ')} WHERE id = $${paramIndex}`,
      values
    )

    if (before) await syncMembershipDepartment(null, id, before.department_id, department_id)

    res.json({ success: true })
  } catch (error) {
    res.locals.errorCause = error
    console.error('Error updating user:', error)
    res.status(500).json({ error: 'Failed to update user' })
  }
})

export default router
