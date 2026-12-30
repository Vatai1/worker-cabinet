import { readFileSync } from 'node:fs'

const css = readFileSync('/home/t.agapitov/.cache/worker-cabinet-redesign/snips/themes.css', 'utf8')
const palettes = {}
for (const m of css.matchAll(/html\[data-palette="([^"]+)"\]\[data-theme="([^"]+)"\]\{([^}]*)\}/g)) {
  const vars = {}
  for (const d of m[3].split(';')) {
    const i = d.indexOf(':')
    if (i === -1) continue
    vars[d.slice(0, i).trim()] = d.slice(i + 1).trim()
  }
  palettes[`${m[1]}:${m[2]}`] = vars
}

export function hexToRgb(hex) {
  const h = hex.replace('#', '')
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
}
export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  let h = 0, s = 0
  const l = (max + min) / 2
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h /= 6
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)]
}
export function hslToRgb([h, s, l]) {
  s /= 100; l /= 100
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255))
}
export const triple = (hex) => rgbToHsl(hexToRgb(hex)).map((v, i) => (i === 0 ? `${v}` : `${v}%`)).join(' ')
export function lum([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
export function contrast(a, b) {
  const la = lum(a), lb = lum(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}
export const parseTriple = (t) => t.split(' ').map((v, i) => (i === 0 ? Number(v) : Number(v.replace('%', ''))))
export const ratio = (t1, t2) => contrast(hslToRgb(parseTriple(t1)), hslToRgb(parseTriple(t2)))
export const darker = (t, dl) => { const [h, s, l] = parseTriple(t); return `${h} ${s}% ${Math.max(0, l - dl)}%` }

export const names = { 'crct:light': 'crct-next light', 'crct:dark': 'crct-next dark', graphite: 'graphite', astryx: 'astryx', warm: 'warm' }
for (const [key, p] of Object.entries(palettes)) {
  console.log(`\n== ${key} ==`)
  for (const [k, v] of Object.entries(p)) {
    if (v.startsWith('#') && v.length === 7) console.log(`  ${k.padEnd(14)} ${v}  ->  ${triple(v)}`)
  }
  console.log(`  primary-dark (accent L-10): ${darker(triple(p['--accent']), 10)}`)
  const bg = triple(p['--bg']), card = triple(p['--surface']), text = triple(p['--text']), text2 = triple(p['--text-2'])
  const pr = triple(p['--accent']), onPr = triple(p['--on-accent'])
  const pairs = [
    ['text/bg', text, bg], ['text/card', text, card], ['muted/bg', text2, bg], ['muted/card', text2, card],
    ['onAccent/accent', onPr, pr],
    ['white/success', '0 0% 100%', triple(p['--success'])], ['bg/success', bg, triple(p['--success'])],
    ['white/warning', '0 0% 100%', triple(p['--warning'])], ['bg/warning', bg, triple(p['--warning'])],
    ['white/danger', '0 0% 100%', triple(p['--danger'])], ['bg/danger', bg, triple(p['--danger'])],
    ['accentText/bg', triple(p['--accent-text']), bg], ['accent/bg', pr, bg],
    ['white/accent', '0 0% 100%', pr], ['onAccent/bg', onPr, bg],
  ]
  for (const [n, a, b] of pairs) console.log(`  ${n.padEnd(16)} ${ratio(a, b).toFixed(2)}`)
}

const existing = {
  'crct:light': { '--background': '213 30% 96%', '--foreground': '215 25% 10%', '--card': '0 0% 100%', '--muted-foreground': '215 10% 42%', '--primary': '213 100% 35%', '--primary-foreground': '0 0% 100%', '--sidebar-bg': '213 100% 35%', '--sidebar-text': '0 0% 100%', '--accent': '172 100% 51%', '--accent-foreground': '0 0% 100%', '--warning': '36 89% 52%', '--warning-foreground': '0 0% 100%', '--success': '152 69% 35%', '--success-foreground': '0 0% 100%', '--destructive': '0 72% 51%', '--destructive-foreground': '0 0% 100%', '--popover': '0 0% 100%', '--popover-foreground': '215 25% 10%' },
  'crct:dark': { '--background': '215 60% 8%', '--foreground': '215 40% 92%', '--card': '215 55% 11%', '--muted-foreground': '215 16% 62%', '--primary': '213 100% 50%', '--primary-foreground': '0 0% 100%', '--sidebar-bg': '215 70% 10%', '--sidebar-text': '215 40% 85%', '--accent': '172 100% 55%', '--accent-foreground': '0 0% 100%', '--warning': '36 89% 56%', '--warning-foreground': '0 0% 100%', '--success': '152 69% 42%', '--success-foreground': '0 0% 100%', '--destructive': '0 72% 58%', '--destructive-foreground': '0 0% 100%', '--popover': '215 55% 13%', '--popover-foreground': '215 40% 92%' },
  'legacy:light': { '--background': '220 18% 97%', '--foreground': '228 50% 6%', '--card': '0 0% 100%', '--muted-foreground': '220 7% 42%', '--primary': '250 89% 65%', '--primary-foreground': '0 0% 100%', '--sidebar-bg': '240 33% 99%', '--sidebar-text': '228 50% 6%', '--accent': '250 89% 65%', '--accent-foreground': '0 0% 100%', '--warning': '36 89% 52%', '--warning-foreground': '0 0% 100%', '--success': '152 69% 35%', '--success-foreground': '0 0% 100%', '--destructive': '0 72% 51%', '--destructive-foreground': '0 0% 100%', '--popover': '0 0% 100%', '--popover-foreground': '228 50% 6%' },
  'legacy:dark': { '--background': '230 30% 6%', '--foreground': '215 40% 92%', '--card': '230 25% 9%', '--muted-foreground': '215 16% 62%', '--primary': '250 95% 68%', '--primary-foreground': '0 0% 100%', '--sidebar-bg': '232 30% 5%', '--sidebar-text': '215 40% 85%', '--accent': '250 95% 68%', '--accent-foreground': '0 0% 100%', '--warning': '36 89% 56%', '--warning-foreground': '0 0% 100%', '--success': '152 69% 42%', '--success-foreground': '0 0% 100%', '--destructive': '0 72% 58%', '--destructive-foreground': '0 0% 100%', '--popover': '230 25% 11%', '--popover-foreground': '215 40% 92%' },
}
for (const [key, p] of Object.entries(existing)) {
  console.log(`\n== existing ${key} ==`)
  const pairs = [
    ['text/bg', p['--foreground'], p['--background']], ['text/card', p['--card-foreground'] ?? p['--foreground'], p['--card']],
    ['muted/bg', p['--muted-foreground'], p['--background']], ['muted/card', p['--muted-foreground'], p['--card']],
    ['onPrimary/primary', p['--primary-foreground'], p['--primary']],
    ['sidebar text/bg', p['--sidebar-text'], p['--sidebar-bg']],
    ['onAccent/accent', p['--accent-foreground'], p['--accent']],
    ['onWarning/warning', p['--warning-foreground'], p['--warning']],
    ['onSuccess/success', p['--success-foreground'], p['--success']],
    ['onDestructive/destructive', p['--destructive-foreground'], p['--destructive']],
    ['primary-as-text/bg', p['--primary'], p['--background']],
    ['accent-as-text/bg', p['--accent'], p['--background']],
  ]
  for (const [n, a, b] of pairs) console.log(`  ${n.padEnd(28)} ${ratio(a, b).toFixed(2)}`)
}
