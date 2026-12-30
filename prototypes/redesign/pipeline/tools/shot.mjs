import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '/home/t.agapitov/worker-cabinet/node_modules/playwright/index.mjs'

const [file, outDir, only = ''] = process.argv.slice(2)
const SCREENS = ['login', 'dashboard', 'vacation', 'employees', 'profile']
const THEMES = ['light', 'dark']
const wanted = new Set(only.split(',').filter(Boolean))
const want = (name) => wanted.size === 0 || wanted.has(name)

mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ru-RU', deviceScaleFactor: 1 })
const page = await ctx.newPage()
const problems = []
page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`))
page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console: ${msg.text()}`) })
page.on('requestfailed', (req) => problems.push(`requestfailed: ${req.url()}`))
let origin = null
page.on('request', (req) => {
  if (!/^https?:/.test(req.url()) || origin === null || new URL(req.url()).origin === origin) return
  problems.push(`external request: ${req.url()}`)
})

const goTo = async (patch) => {
  await page.evaluate((next) => {
    const root = document.documentElement
    Object.entries(next).forEach(([key, value]) => { root.dataset[key] = value })
    root.dispatchEvent(new CustomEvent('proto:change', { detail: { ...root.dataset } }))
  }, patch)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() => typeof window.CabinetScene === 'undefined' || [...document.querySelectorAll('canvas[data-scene-mount]')].filter((c) => c.clientWidth > 0).every((c) => c.dataset.ready === 'true' || c.dataset.fallback === 'true'), null, { timeout: 8000 }).catch(() => problems.push(`scene not ready on ${JSON.stringify(patch)}`))
  await page.mouse.move(980, 420)
  await page.waitForTimeout(450)
}
const snap = (name, fullPage = true) => page.screenshot({ path: `${outDir}/${name}.png`, fullPage })
const overflow = async (label) => {
  const x = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  if (x > 0) problems.push(`horizontal overflow ${label}: ${x}px`)
}
const openNav = async (name) => {
  await page.mouse.move(1400, 890)
  await page.waitForTimeout(300)
  const hasHook = await page.evaluate(() => typeof window.__protoOpenNav === 'function')
  if (hasHook) await page.evaluate(() => window.__protoOpenNav(true))
  else { await page.hover('[data-nav-demo]'); problems.push('no __protoOpenNav hook') }
  await page.waitForTimeout(450)
  await snap(name, false)
  if (hasHook) await page.evaluate(() => window.__protoOpenNav(false))
  await page.mouse.move(980, 420)
}

if (/^https?:/.test(file)) origin = new URL(file).origin
await page.goto(/^https?:/.test(file) ? file : pathToFileURL(resolve(file)).href)
await page.evaluate(() => document.fonts.ready)
await page.waitForTimeout(400)
const state = await page.evaluate(() => ({ ...document.documentElement.dataset }))
const hasScene = 'scene' in state
const motifs = hasScene ? ['network', 'grid'] : []
const other = motifs.find((m) => m !== state.motif) || motifs[0]
const base = { scene: state.scene || 'band', motif: state.motif || 'network', palette: state.palette }
const palettes = 'palette' in state ? await page.evaluate(() => [...document.querySelectorAll('select[data-select="palette"] option')].map((o) => o.value)) : []

if (want('bar')) {
  await page.click('.px-bar [data-go="vacation"]')
  await page.click('.px-bar [data-mode="dark"]')
  if (hasScene) await page.click('.px-bar [data-scene-go="full"]')
  if (palettes.length) await page.selectOption('.px-bar [data-select="palette"]', palettes[1])
  const after = await page.evaluate(() => ({ ...document.documentElement.dataset }))
  const font = await page.evaluate(() => document.fonts.check('14px "Azoft Sans"', 'Привет'))
  console.log(`bar: screen=${after.screen} theme=${after.theme}${hasScene ? ` scene=${after.scene}` : ''}${palettes.length ? ` palette=${after.palette}` : ''} brandFontLoaded=${font}`)
  if (after.screen !== 'vacation' || after.theme !== 'dark' || (hasScene && after.scene !== 'full') || (palettes.length && after.palette !== palettes[1])) problems.push('prototype bar does not switch state')
}
await page.addStyleTag({ content: '.px-bar{display:none!important}' })

for (const theme of THEMES) {
  for (const screen of SCREENS) {
    if (!want(`${screen}-${theme}`)) continue
    await goTo({ screen, theme, ...base })
    await snap(`${screen}-${theme}`)
    await overflow(`${screen}-${theme}`)
  }
  if (want(`nav-open-${theme}`)) {
    await goTo({ screen: 'dashboard', theme, ...base })
    await openNav(`nav-open-${theme}`)
  }
  if (hasScene) {
    for (const screen of ['login', 'dashboard']) {
      if (!want(`motif-${screen}-${theme}`)) continue
      await goTo({ screen, theme, scene: base.scene, motif: other, palette: base.palette })
      await snap(`motif-${screen}-${theme}`)
    }
    if (want(`scene-full-${theme}`)) {
      await goTo({ screen: 'employees', theme, scene: 'full', motif: base.motif, palette: base.palette })
      await snap(`scene-full-${theme}`)
    }
  }
}

for (const palette of palettes) {
  for (const theme of THEMES) {
    for (const screen of ['dashboard', 'login', 'employees', 'vacation']) {
      if (!want(`theme-${palette}-${screen}-${theme}`)) continue
      await goTo({ screen, theme, scene: base.scene, motif: base.motif, palette })
      await snap(`theme-${palette}-${screen}-${theme}`)
      await overflow(`${palette}-${screen}-${theme}`)
    }
    if (theme === 'dark' && want(`theme-${palette}-nav-dark`)) {
      await goTo({ screen: 'dashboard', theme, scene: base.scene, motif: base.motif, palette })
      await openNav(`theme-${palette}-nav-dark`)
    }
  }
}

if (want('mobile-login-light') || want('mobile-dashboard-light')) {
  await page.setViewportSize({ width: 390, height: 844 })
  for (const screen of ['login', 'dashboard']) {
    if (!want(`mobile-${screen}-light`)) continue
    await goTo({ screen, theme: 'light', ...base })
    await snap(`mobile-${screen}-light`)
    await overflow(`mobile-${screen}`)
  }
}

console.log(`saved to ${outDir}`)
console.log(problems.length ? problems.join('\n') : 'no page errors, no external requests, no horizontal overflow')
await browser.close()
