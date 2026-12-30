import express from 'express'
import { authenticateToken } from '../middleware/auth.js'
import { asyncHandler } from '../middleware/errors.js'
import { currentOrgId } from '../lib/orgQuery.js'
import { DEFAULT_UI_THEME, uiThemeCatalog, getInheritedUiTheme } from '../lib/uiThemes.js'

const router = express.Router()

router.use(authenticateToken)

/**
 * @swagger
 * /appearance:
 *   get:
 *     tags: [Appearance]
 *     summary: Тема оформления из настроек модуля appearance, каталог тем и системная тема по умолчанию
 *     description: 'activeTheme берётся из настроек организации (module_overrides), затем глобальных (modules), затем системной темы; неизвестные id пропускаются. Личная тема пользователя — GET /users/me/ui-theme'
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Настройки внешнего вида и каталог тем
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [activeTheme, themes, defaultTheme]
 *               properties:
 *                 activeTheme:
 *                   type: string
 *                   description: 'Тема организации или глобальная'
 *                   example: crct
 *                 themes:
 *                   type: array
 *                   description: Каталог тем
 *                   items:
 *                     $ref: '#/components/schemas/UiThemeListItem'
 *                 defaultTheme:
 *                   type: string
 *                   description: Системная тема по умолчанию
 *                   example: crct
 *       401:
 *         description: Требуется авторизация
 */
router.get('/', asyncHandler(async (req, res) => {
  const { theme } = await getInheritedUiTheme(currentOrgId(req))
  res.json({ activeTheme: theme, themes: uiThemeCatalog(), defaultTheme: DEFAULT_UI_THEME })
}))

export default router
