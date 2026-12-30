import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { themes, defaultThemeId } from '/home/t.agapitov/.local/share/opencode/worktree/8caba5/redesign/shared/theme/themes.ts'

const root = '/home/t.agapitov/.local/share/opencode/worktree/8caba5/redesign'
const css = readFileSync('/home/t.agapitov/.cache/worker-cabinet-redesign/snips/themes.css', 'utf8')
const palettes = {}
for (const m of css.matchAll(/html\[data-palette="([^"]+)"\]\[data-theme="([^"]+)"\]\{([^}]*)\}/g)) {
  const vars = {}
  for (const d of m[3].split(';')) { const i = d.indexOf(':'); if (i !== -1) vars[d.slice(0, i).trim()] = d.slice(i + 1).trim() }
  palettes[`${m[1]}:${m[2]}`] = vars
}
const toRgb = (h) => [0, 2, 4].map((i) => parseInt(h.replace('#', '').slice(i, i + 2), 16))
const toHsl = ([r, g, b]) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6 }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)] }
const tri = (hex) => toHsl(toRgb(hex)).map((v, i) => (i ? `${v}%` : `${v}`)).join(' ')
const darker = (t, dl) => { const [h, s, l] = t.split(' ').map((v, i) => (i ? +v.replace('%', '') : +v)); return `${h} ${s}% ${Math.max(0, l - dl)}%` }

const expected = (p) => ({
  '--background': tri(p['--bg']), '--foreground': tri(p['--text']), '--card': tri(p['--surface']), '--card-foreground': tri(p['--text']),
  '--popover': tri(p['--pop']), '--popover-foreground': tri(p['--text']), '--primary': tri(p['--accent']), '--primary-foreground': tri(p['--on-accent']),
  '--primary-light': tri(p['--accent-hover']), '--primary-dark': darker(tri(p['--accent']), 10), '--secondary': tri(p['--surface-2']), '--secondary-foreground': tri(p['--text']),
  '--muted': tri(p['--surface-2']), '--muted-foreground': tri(p['--text-2']), '--accent': tri(p['--accent']), '--accent-foreground': tri(p['--on-accent']),
  '--destructive': tri(p['--danger']), '--destructive-foreground': '0 0% 100%', '--border': tri(p['--border']), '--input': tri(p['--border']), '--ring': tri(p['--accent']),
  '--success': tri(p['--success']), '--success-foreground': '0 0% 100%', '--warning': tri(p['--warning']), '--warning-foreground': '0 0% 100%',
  '--sidebar-bg': tri(p['--surface']), '--sidebar-border': tri(p['--border']), '--sidebar-text': tri(p['--text']),
  '--sidebar-active-bg': `${tri(p['--accent'])} / ${p['--theme'] === 'dark' ? 0.16 : 0.12}`, '--sidebar-active-text': tri(p['--accent-text']), '--glow-color': tri(p['--accent']),
})
const paletteOf = { graphite: ['graphite:light', 'graphite:dark'], 'crct-next': ['crct:light', 'crct:dark'], astryx: ['astryx:light', 'astryx:dark'], warm: ['warm:light', 'warm:dark'] }
let bad = 0
for (const [id, [l, d]] of Object.entries(paletteOf)) {
  for (const [mode, key] of [['light', l], ['dark', d]]) {
    const exp = expected({ ...palettes[key], '--theme': mode })
    for (const [k, v] of Object.entries(exp)) {
      if (themes[id][mode][k] !== v) { bad++; console.log(`MISMATCH ${id}.${mode} ${k}: file=${themes[id][mode][k]} expected=${v}`) }
    }
    for (const k of Object.keys(themes[id][mode])) if (!(k in exp) && k !== '--radius') { bad++; console.log(`EXTRA ${id}.${mode} ${k}`) }
  }
  console.log(`${id}: radius=${themes[id].light['--radius']} name=${themes[id].name} sidebar=${themes[id].sidebar}`)
}
const keysets = Object.entries(themes).map(([id, t]) => [id, Object.keys(t.light).join(','), Object.keys(t.dark).join(',')])
for (const [id, l, d] of keysets) { if (l !== keysets[0][1] || d !== keysets[0][2]) { bad++; console.log(`KEYSET DIFF ${id}`) } }
console.log('keysets identical across', keysets.length, 'themes:', keysets.length === 6 && !bad)

const head = execSync('git show HEAD:shared/theme/themes.ts', { cwd: root, encoding: 'utf8' }).replace(/^interface[\s\S]*?^}\n/m, '').replace('export const themes: Record<string, ThemeSet> =', 'export default').replace(/\nexport const defaultThemeId.*$/m, '')
const writeFileSync = (await import('node:fs')).writeFileSync
writeFileSync('/tmp/opencode/e1-themes-head.mts', head)
const old = (await import('/tmp/opencode/e1-themes-head.mts')).default
for (const id of ['crct', 'legacy']) for (const mode of ['light', 'dark']) {
  for (const [k, v] of Object.entries(old[id][mode])) if (themes[id][mode][k] !== v) { bad++; console.log(`CHANGED ${id}.${mode} ${k}: ${v} -> ${themes[id][mode][k]}`) }
  for (const k of Object.keys(themes[id][mode])) if (!(k in old[id][mode])) console.log(`added ${id}.${mode} ${k} = ${themes[id][mode][k]}`)
}
for (const k of ['name', 'description', 'logo', 'favicon']) if (JSON.stringify(old.crct[k]) !== JSON.stringify(themes.crct[k])) { bad++; console.log(`CHANGED crct.${k}`) }
console.log('defaultThemeId =', defaultThemeId, '| order:', Object.keys(themes).join(', '))
console.log(bad ? `PROBLEMS: ${bad}` : 'ALL VALUES OK')
process.exit(bad ? 1 : 0)
