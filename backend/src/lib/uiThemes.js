import { query } from '../config/database.js'

export const UI_THEMES = [
  { id: 'crct', name: 'ЦРЦТ (фирменная)' },
  { id: 'legacy', name: 'Классическая' },
  { id: 'graphite', name: 'Графит' },
  { id: 'crct-next', name: 'ЦРЦТ 2.0' },
  { id: 'astryx', name: 'Astryx' },
  { id: 'warm', name: 'Тёплый' },
]

export const DEFAULT_UI_THEME = 'crct'

const THEME_IDS = new Set(UI_THEMES.map((theme) => theme.id))

export function isUiThemeId(value) {
  return typeof value === 'string' && THEME_IDS.has(value)
}

export function normalizeUiTheme(value) {
  return isUiThemeId(value) ? value : null
}

export function uiThemeCatalog() {
  return UI_THEMES.map(({ id, name }) => ({ id, name }))
}

export async function getInheritedUiTheme(orgId) {
  const result = await query(
    `SELECT m.settings AS global_settings, mo.settings AS org_settings
     FROM modules m
     LEFT JOIN module_overrides mo ON mo.module_code = m.code AND mo.org_id = $1
     WHERE m.code = 'appearance' AND m.organization_id IS NULL`,
    [orgId ?? null]
  )
  const row = result.rows[0]
  const orgTheme = normalizeUiTheme(row?.org_settings?.activeTheme)
  if (orgTheme) return { theme: orgTheme, source: 'org' }
  const globalTheme = normalizeUiTheme(row?.global_settings?.activeTheme)
  if (globalTheme) return { theme: globalTheme, source: 'global' }
  return { theme: DEFAULT_UI_THEME, source: 'default' }
}

export function resolveUiTheme(personalTheme, inherited) {
  const own = normalizeUiTheme(personalTheme)
  if (own) return { ui_theme: own, source: 'user', effective: own }
  const fallback = inherited && isUiThemeId(inherited.theme) ? inherited : { theme: DEFAULT_UI_THEME, source: 'default' }
  return { ui_theme: null, source: fallback.source, effective: fallback.theme }
}

export async function getUserUiTheme(userId, orgId) {
  const [personal, inherited] = await Promise.all([
    query('SELECT ui_theme FROM users WHERE id = $1', [userId]),
    getInheritedUiTheme(orgId),
  ])
  return resolveUiTheme(personal.rows[0]?.ui_theme, inherited)
}
