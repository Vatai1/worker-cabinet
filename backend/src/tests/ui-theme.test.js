import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import { query } from '../config/database.js'
import { UI_THEMES, DEFAULT_UI_THEME, resolveUiTheme } from '../lib/uiThemes.js'
import { BASE, getEmployeeToken, getEmployeeUser } from './helpers.js'

const IDS = UI_THEMES.map((theme) => theme.id)
const stamp = Date.now()

async function call(method, path, token, body, orgId = 1) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Organization-Id': String(orgId) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  const raw = res.headers.getSetCookie().find((cookie) => cookie.startsWith('ui_theme=')) || ''
  return { status: res.status, data, attributes: raw, cookie: raw ? raw.split(';')[0].slice('ui_theme='.length) : null }
}

const storedTheme = async (id) => (await query('SELECT ui_theme FROM users WHERE id = $1', [id])).rows[0].ui_theme

let token, employee, previous
let orgId, orgUser

before(async () => {
  token = await getEmployeeToken()
  employee = await getEmployeeUser()
  previous = await storedTheme(employee.id)
})

after(async () => {
  if (employee) await query('UPDATE users SET ui_theme = $1 WHERE id = $2', [previous ?? null, employee.id])
  if (orgUser) await query('DELETE FROM users WHERE id = $1', [orgUser.id])
  if (orgId) await query('DELETE FROM organizations WHERE id = $1', [orgId])
})

describe('Личная тема оформления', () => {
  it('каталог тем и тема по умолчанию отдаются в /appearance только авторизованным', async () => {
    assert.equal((await fetch(`${BASE}/appearance`)).status, 401)
    const response = await call('GET', '/appearance', token)
    assert.equal(response.status, 200)
    assert.deepEqual(response.data.themes, UI_THEMES.map(({ id, name }) => ({ id, name })))
    assert.equal(response.data.defaultTheme, DEFAULT_UI_THEME)
    assert.ok(IDS.includes(response.data.activeTheme))
  })

  it('личная тема устанавливается, читается с source user и ставит cookie', async () => {
    const saved = await call('PUT', '/users/me/ui-theme', token, { ui_theme: ' graphite ' })
    assert.equal(saved.status, 200, JSON.stringify(saved.data))
    assert.deepEqual(saved.data, { ui_theme: 'graphite', source: 'user', effective: 'graphite' })
    assert.equal(saved.cookie, 'graphite')
    assert.match(saved.attributes, /Path=\//)
    assert.match(saved.attributes, /SameSite=Lax/)
    assert.match(saved.attributes, /Max-Age=31536000/)
    assert.doesNotMatch(saved.attributes, /HttpOnly/)
    assert.equal(await storedTheme(employee.id), 'graphite')
    const read = await call('GET', '/users/me/ui-theme', token)
    assert.equal(read.status, 200)
    assert.deepEqual(read.data, saved.data)
    assert.equal(read.cookie, 'graphite')
  })

  it('null и пустая строка сбрасывают личную тему и возвращают унаследованную', async () => {
    for (const body of [{ ui_theme: null }, { ui_theme: '' }, { ui_theme: '   ' }]) {
      assert.equal((await call('PUT', '/users/me/ui-theme', token, { ui_theme: 'warm' })).status, 200)
      const reset = await call('PUT', '/users/me/ui-theme', token, body)
      assert.equal(reset.status, 200, JSON.stringify(reset.data))
      assert.equal(reset.data.ui_theme, null)
      assert.ok(['org', 'global', 'default'].includes(reset.data.source))
      assert.ok(IDS.includes(reset.data.effective))
      assert.equal(reset.cookie, reset.data.effective)
      assert.equal(await storedTheme(employee.id), null)
      assert.deepEqual((await call('GET', '/users/me/ui-theme', token)).data, reset.data)
    }
  })

  it('неизвестная тема и некорректное значение дают 400 и ничего не меняют', async () => {
    assert.equal((await call('PUT', '/users/me/ui-theme', token, { ui_theme: 'astryx' })).status, 200)
    for (const body of [{ ui_theme: 'neon' }, { ui_theme: 'CRCT' }, { ui_theme: 42 }, { ui_theme: true }, { ui_theme: {} }, {}]) {
      const rejected = await call('PUT', '/users/me/ui-theme', token, body)
      assert.equal(rejected.status, 400, JSON.stringify(body))
      assert.equal(rejected.data.code, 'VALIDATION_ERROR')
      assert.equal(rejected.cookie, null)
    }
    assert.equal(await storedTheme(employee.id), 'astryx')
    assert.deepEqual((await call('GET', '/users/me/ui-theme', token)).data, { ui_theme: 'astryx', source: 'user', effective: 'astryx' })
  })

  it('неизвестные id в сохранённых значениях не применяются', () => {
    assert.deepEqual(resolveUiTheme('neon', { theme: 'warm', source: 'org' }), { ui_theme: null, source: 'org', effective: 'warm' })
    assert.deepEqual(resolveUiTheme(null, { theme: 'neon', source: 'global' }), { ui_theme: null, source: 'default', effective: DEFAULT_UI_THEME })
    assert.deepEqual(resolveUiTheme(undefined, undefined), { ui_theme: null, source: 'default', effective: DEFAULT_UI_THEME })
  })

  it('без личной темы наследуется тема организации, затем глобальная', async () => {
    orgId = (await query('INSERT INTO organizations (name,slug) VALUES ($1,$2) RETURNING id', ['Тема оформления', `ui-theme-${stamp}`])).rows[0].id
    const { rows: [created] } = await query(
      "INSERT INTO users (email,password_hash,first_name,last_name,position,role,hire_date,status) VALUES ($1,'','Тест','Тема','Специалист','employee','2020-01-01','active') RETURNING id",
      [`ui-theme-${stamp}@ui-theme.invalid`]
    )
    orgUser = { ...created, token: jwt.sign({ id: created.id }, process.env.JWT_SECRET) }
    await query('INSERT INTO user_organizations (user_id,org_id,org_role,department_id) VALUES ($1,$2,$3,NULL)', [created.id, orgId, 'employee'])
    await query("INSERT INTO module_overrides (org_id, module_code, settings) VALUES ($1, 'appearance', $2)", [orgId, JSON.stringify({ activeTheme: 'warm' })])

    const inherited = { ui_theme: null, source: 'org', effective: 'warm' }
    const read = await call('GET', '/users/me/ui-theme', orgUser.token, undefined, orgId)
    assert.equal(read.status, 200)
    assert.deepEqual(read.data, inherited)
    assert.equal(read.cookie, 'warm')

    const personal = await call('PUT', '/users/me/ui-theme', orgUser.token, { ui_theme: 'astryx' }, orgId)
    assert.equal(personal.status, 200, JSON.stringify(personal.data))
    assert.deepEqual(personal.data, { ui_theme: 'astryx', source: 'user', effective: 'astryx' })
    assert.deepEqual((await call('PUT', '/users/me/ui-theme', orgUser.token, { ui_theme: null }, orgId)).data, inherited)

    await query("DELETE FROM module_overrides WHERE org_id = $1 AND module_code = 'appearance'", [orgId])
    const globalTheme = (await query("SELECT settings->>'activeTheme' AS theme FROM modules WHERE code = 'appearance' AND organization_id IS NULL")).rows[0]?.theme
    const fallback = await call('GET', '/users/me/ui-theme', orgUser.token, undefined, orgId)
    assert.deepEqual(fallback.data, IDS.includes(globalTheme)
      ? { ui_theme: null, source: 'global', effective: globalTheme }
      : { ui_theme: null, source: 'default', effective: DEFAULT_UI_THEME })
    assert.equal(fallback.cookie, fallback.data.effective)
  })
})
