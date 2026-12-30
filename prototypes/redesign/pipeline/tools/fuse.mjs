import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const ROOT = '/home/t.agapitov/worker-cabinet/prototypes/redesign'
const SNIPS = '/home/t.agapitov/.cache/worker-cabinet-redesign/snips'
const base = readFileSync(`${ROOT}/04-graphite/src.html`, 'utf8')
const snip = (name) => readFileSync(`${SNIPS}/${name}`, 'utf8').trimEnd()
const fail = (label) => { throw new Error(`anchor not found or not unique: ${label}`) }
const swap = (text, from, to, label) => {
  const at = text.indexOf(from)
  if (at < 0 || text.indexOf(from, at + from.length) >= 0) fail(label)
  return text.slice(0, at) + to + text.slice(at + from.length)
}
const cut = (text, from, to, replacement, label) => {
  const start = text.indexOf(from)
  if (start < 0) fail(label)
  const end = text.indexOf(to, start)
  if (end < 0) fail(`${label} (end)`)
  return text.slice(0, start) + replacement + text.slice(end)
}
const between = (text, from, to, label) => {
  const start = text.indexOf(from)
  if (start < 0) fail(label)
  const end = text.indexOf(to, start)
  if (end < 0) fail(`${label} (end)`)
  return { start, end: end + to.length, text: text.slice(start, end + to.length) }
}

const SCENE_DARK = '--scene-node:#A9B8C6;--scene-node-2:#6F8093;--scene-accent:#2FD3BE;--scene-line:#2FD3BE;--scene-line-opacity:.36;--scene-pulse:#5EE0CF;--scene-glow:1'
const SCENE_LIGHT = '--scene-node:#2F4A58;--scene-node-2:#5A7080;--scene-accent:#0B8071;--scene-line:#0B8071;--scene-line-opacity:.24;--scene-pulse:#0B6E62;--scene-glow:0'
const OLD_RESP = '.sb{position:fixed;top:0;bottom:0;left:0;width:280px;z-index:60;transform:translateX(-100%);transition:transform .2s ease;border-right:1px solid var(--border)}\nhtml[data-nav="open"] .sb{transform:none;box-shadow:0 0 60px rgba(0,0,0,.5)}\n.sb-in{position:static;height:100%}\n'
const OLD_ZONE = "  const ZONE_OF = { dashboard: 'mine', vacation: 'mine', employees: 'people', profile: 'people' }"
const NEW_ZONE = "  const ZONE_OF = { dashboard: 'home', vacation: 'mine', employees: 'people', profile: 'people' }"
const USER = snip('user.html')
const RADIUS = { '4': '0', '5': '0', '6': '1', '8': '2', '10': '3' }
const themeRadius = (css) => css.replace(/border-radius:([^;}]+)/g, (m, value) => `border-radius:${value.replace(/\b(10|8|6|5|4)px\b/g, (px, n) => `var(--r-${RADIUS[n]})`)}`)

const build = (cfg) => {
  const rail = cfg.nav === 'rail'
  let s = base
  s = swap(s, '<html lang="ru" data-screen="dashboard" data-theme="dark">', `<html lang="ru" data-screen="dashboard" data-theme="dark" data-scene="band" data-motif="${cfg.motif}">`, 'html')
  s = swap(s, '<title>Кабинет работника · Прототип 04 · Графит</title>', `<title>${cfg.title}</title>`, 'title')
  s = swap(s, '--thumb-b:#10201D}', `--thumb-b:#10201D;${SCENE_DARK}}`, 'dark tokens')
  s = swap(s, '--thumb-b:#E9EDF2}', `--thumb-b:#E9EDF2;${SCENE_LIGHT}}`, 'light tokens')
  s = swap(s, 'html[data-theme="dark"] .px-btn[data-mode="dark"]{background:rgba(255,255,255,.18);color:#fff}', `html[data-theme="dark"] .px-btn[data-mode="dark"]{background:rgba(255,255,255,.18);color:#fff}\n${snip('bar.css')}${cfg.themes ? `\n${snip('bar-select.css')}` : ''}`, 'bar css')
  if (cfg.themes) {
    s = swap(s, `data-motif="${cfg.motif}">`, `data-motif="${cfg.motif}" data-palette="graphite">`, 'palette attr')
    s = s.replace(/^html\[data-theme="dark"\]\{color-scheme:dark;.*\}\n/m, `${snip('themes.css')}\n`)
    s = s.replace(/^html\[data-theme="light"\]\{color-scheme:light;.*\}\n/m, '')
    if (!s.includes('data-palette="warm"][data-theme="dark"]') || /html\[data-theme="(dark|light)"\]\{color-scheme/.test(s)) fail('theme rules')
    const AV = { '2FD3BE': '0', '7FA6F8': '1', 'F6B84A': '2', 'F28DA0': '3', '9BD46A': '4', 'B99CF5': '5' }
    s = s.replace(/--av:#(2FD3BE|7FA6F8|F6B84A|F28DA0|9BD46A|B99CF5)/g, (m, hex) => `--av:var(--av-${AV[hex]})`)
    if (/--av:#/.test(s)) fail('avatar vars')
  }
  s = cut(s, '.sb{background:var(--surface);border-right:1px solid var(--border)}', '.brand{display:flex;align-items:center;gap:10px;height:36px', '', 'old sidebar css')
  s = cut(s, '.zn-list{flex:1;min-height:0', 'html[data-theme="dark"] .ib[data-mode="dark"]', '', 'old zones css')
  s = swap(s, '@media (max-width:1180px){', `${snip('common.css')}\n${snip(rail ? 'rail.css' : 'topnav.css')}\n${cfg.calendar ? `${snip('vac.css')}\n` : ''}@media (max-width:1180px){`, 'css insert')
  if (cfg.calendar) {
    s = swap(s, '<p class="sub">Заявления, баланс дней и согласования</p>', '<p class="sub">Заявления, баланс дней, календарь и согласования</p>', 'vacation subtitle')
    s = swap(s, '</script>\n</body>', `</script>\n<script>\n${snip('vac.js')}\n</script>\n</body>`, 'vacation script')
  }
  s = swap(s, OLD_RESP, `${snip(rail ? 'rail.mobile.css' : 'topnav.mobile.css')}\n`, 'responsive')
  s = swap(s, '  <section class="lg-brand">\n    <div class="brand">', '  <section class="lg-brand">\n    <canvas class="scene" data-scene-mount="login" aria-hidden="true"></canvas>\n    <div class="lg-scrim" aria-hidden="true"></div>\n    <div class="brand">', 'login canvas')

  const dashAt = s.indexOf('<main data-screen-id="dashboard" class="page">')
  const ph = between(s, '      <div class="ph">\n', '\n      </div>', 'dashboard header')
  const annc = between(s, '      <div class="annc" id="annc">', '\n      </div>', 'announcement')
  const kpi = between(s, '      <div class="kpis num">', '\n      </div>', 'kpis')
  if (!(dashAt < ph.start && ph.end <= annc.start && annc.end <= kpi.start)) fail('dashboard order')
  s = s.slice(0, ph.start) + '      <section class="hero" aria-label="Сводка дня">\n        <canvas class="scene" data-scene-mount="band" aria-hidden="true"></canvas>\n        <div class="hero-scrim" aria-hidden="true"></div>\n        <div class="hero-in">\n' + ph.text + '\n' + kpi.text + '\n        </div>\n      </section>' + s.slice(ph.end, kpi.start) + s.slice(kpi.end)

  if (cfg.calendar) {
    const at = s.indexOf('      <section class="card" aria-label="Мои заявления">')
    const closing = '      </section>\n    </main>'
    const close = s.indexOf(closing, at)
    if (at < 0 || close < 0) fail('vacation section')
    s = `${s.slice(0, at)}      <div class="vp">\n${s.slice(at, close)}      </section>\n${snip('vac.html')}\n      </div>${s.slice(close + '      </section>'.length)}`
  }

  s = swap(s, '  <div class="main">\n', '  <div class="main">\n    <canvas class="scene scene-bg" data-scene-mount="bg" aria-hidden="true"></canvas>\n', 'bg canvas')
  const aside = /\n  <aside class="sb"[\s\S]*?\n  <\/aside>/
  if (!aside.test(s)) fail('old aside')
  s = s.replace(aside, rail ? `\n${snip('rail.html')}` : '')
  if (rail) {
    s = swap(s, '          </div>\n        </div>\n      </div>\n    </header>', `          </div>\n${USER}\n        </div>\n      </div>\n    </header>`, 'header user')
  } else {
    s = cut(s, '    <header class="hd">', '    <main data-screen-id="dashboard" class="page">', `${snip('topnav.html').replace('{{USER}}', USER.replace(/hd-user/g, 'top-user'))}\n`, 'header')
  }
  s = swap(s, '\n<div class="scrim" id="scrim" hidden></div>', `\n${snip(rail ? 'fly.html' : 'mega.html')}\n<div class="scrim" id="scrim" hidden></div>`, 'nav panel')
  s = cut(s, '<div class="ovl" id="catalog" hidden>', '<div class="ovl top" id="cmdk" hidden>', '', 'catalog html')
  s = swap(s, '<span class="px-title">04 · Графит</span>', `<span class="px-title">${cfg.pxTitle}</span>`, 'bar title')
  s = swap(s, '  <button type="button" class="px-btn" data-mode="dark">Тёмная</button>\n</div>', `  <button type="button" class="px-btn" data-mode="dark">Тёмная</button>\n${snip('bar.html')}${cfg.themes ? snip('bar-themes.html') : ''}\n</div>`, 'bar buttons')
  s = cut(s, "<script>\n(() => {\n  const root = document.documentElement\n  const SCREENS = ['login'", "\n<script>\n(() => {\n  const root = document.documentElement\n  const SCREEN_IDS", `<script src="../assets/cabinet-scene.js"></script>\n<script>\n${snip(cfg.themes ? 'controller-themes.js' : 'controller.js')}\n</script>`, 'controller')
  s = swap(s, 'new URLSearchParams({ screen: root.dataset.screen, theme: root.dataset.theme }).toString()', 'new URLSearchParams({ screen: root.dataset.screen, theme: root.dataset.theme, scene: root.dataset.scene, motif: root.dataset.motif }).toString()', 'guard')
  s = swap(s, OLD_ZONE, NEW_ZONE, 'zone map')
  s = cut(s, "  const sb = $('#sb')", '\n\n  const closeNav = () =>', `\n${snip(rail ? 'rail.js' : 'topnav.js')}`, 'nav js')
  s = swap(s, "$$('.pop-notif, #sb-notif')", "$$('.pop-notif')", 'notif pop')
  s = swap(s, '\n  syncZone()\n})()\n</script>', '\n})()\n</script>', 'syncZone tail')

  for (const leftover of ["id=\"sb\"", '$(\'#sb\')', '.zn-', 'id="catalog"', 'catQ', 'setOverlay', 'filterCat']) {
    if (s.includes(leftover)) fail(`leftover ${leftover}`)
  }
  if (s.split('{{SPRITE}}').length !== 2) fail('sprite placeholder')
  if (cfg.themes) {
    const start = s.indexOf('<style>') + 7
    const end = s.indexOf('</style>')
    s = s.slice(0, start) + themeRadius(s.slice(start, end)) + s.slice(end)
    if (/border-radius:(4|5|6|8|10)px/.test(s.slice(start, end))) fail('hardcoded radius')
  }
  mkdirSync(`${ROOT}/${cfg.slug}`, { recursive: true })
  writeFileSync(`${ROOT}/${cfg.slug}/src.html`, s)
  console.log(`${cfg.slug}: ${(Buffer.byteLength(s) / 1024).toFixed(1)} KB, ${s.split('\n').length} lines`)
}

const VARIANTS = {
  '05-graphite-rail': { nav: 'rail', slug: '05-graphite-rail', motif: 'network', title: 'Кабинет работника · Прототип 05 · Графит и рейл', pxTitle: '05 · Графит + рейл' },
  '06-graphite-menu': { nav: 'top', slug: '06-graphite-menu', motif: 'grid', title: 'Кабинет работника · Прототип 06 · Графит и меню', pxTitle: '06 · Графит + меню' },
  '07-themes': { nav: 'rail', themes: true, calendar: true, slug: '07-themes', motif: 'network', title: 'Кабинет работника · Прототип 07 · Рейл и темы', pxTitle: '07 · темы' },
}
const wanted = process.argv.slice(2)
for (const slug of wanted.length ? wanted : Object.keys(VARIANTS)) build(VARIANTS[slug])
