import { chromium } from '/home/t.agapitov/worker-cabinet/node_modules/playwright/index.mjs'

const [query = 'screen=dashboard', dir = '07-themes'] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto(`file:///home/t.agapitov/worker-cabinet/prototypes/redesign/${dir}/index.html?${query}`)
await page.waitForTimeout(600)
const info = await page.evaluate(() => {
  const cal = document.getElementById('cal')
  const rules = []
  for (const sheet of document.styleSheets) {
    let top
    try { top = sheet.cssRules } catch { continue }
    const walk = (r) => {
      if (r.selectorText && r.selectorText.includes('.cal')) rules.push(r.cssText.slice(0, 200))
      if (r.cssRules) for (const c of r.cssRules) walk(c)
    }
    for (const rule of top) walk(rule)
  }
  const items = [...cal.children].map((el) => {
    const cs = getComputedStyle(el)
    return { cls: el.className, w: Math.round(el.getBoundingClientRect().width), minW: cs.minWidth, ws: cs.whiteSpace, gtc: cs.gridTemplateColumns }
  })
  const probe = (value) => { cal.style.gridTemplateColumns = value; const out = getComputedStyle(cal).gridTemplateColumns; cal.style.gridTemplateColumns = ''; return out }
  const cs = getComputedStyle(cal)
  return {
    rules,
    wide: items.filter((i) => i.w > 100).slice(0, 2),
    cols: cs.gridTemplateColumns,
    gap: cs.columnGap,
    withMinmax: probe('repeat(7,minmax(0,1fr))'),
    withRepeat: probe('repeat(7,1fr)'),
    withFixed: probe('repeat(7,50px)'),
    childCount: cal.children.length,
  }
})
console.log(JSON.stringify(info, null, 1))
await browser.close()
