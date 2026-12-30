import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs'

const OUT = process.argv[2]
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'
const cssUrl = 'https://fonts.googleapis.com/css2?family=Azoft+Sans:wght@400;500;600;700&display=swap'
const KEEP = new Set(['cyrillic', 'latin'])

mkdirSync(`${OUT}/assets/fonts`, { recursive: true })

const get = async (url) => {
  const res = await fetch(url, { headers: { 'user-agent': UA } })
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res
}

try {
  const css = await (await get(cssUrl)).text()
  const blocks = css.match(/\/\* ([a-z-]+) \*\/\s*@font-face\s*{[^}]+}/g) || []
  const faces = []
  for (const block of blocks) {
    const subset = block.match(/\/\* ([a-z-]+) \*\//)[1]
    if (!KEEP.has(subset)) continue
    const weight = block.match(/font-weight:\s*([^;]+);/)[1].trim()
    const url = block.match(/url\((https:[^)]+\.woff2)\)/)[1]
    const range = block.match(/unicode-range:\s*([^;]+);/)[1].trim()
    const file = `azoft-sans-${weight.replace(/\s+/g, '-')}-${subset}.woff2`
    const buf = Buffer.from(await (await get(url)).arrayBuffer())
    writeFileSync(`${OUT}/assets/fonts/${file}`, buf)
    faces.push({ weight, subset, file, range, size: buf.length })
  }
  if (!faces.length) throw new Error('no font faces parsed')
  const rules = faces.map((f) => `@font-face{font-family:'Azoft Sans';font-style:normal;font-weight:${f.weight};font-display:swap;src:url('fonts/${f.file}') format('woff2');unicode-range:${f.range}}`)
  writeFileSync(`${OUT}/assets/fonts.css`, rules.join('\n') + '\n')
  console.log(JSON.stringify(faces.map(({ weight, subset, size }) => ({ weight, subset, size }))))
} catch (err) {
  const brand = '/home/t.agapitov/worker-cabinet/.claude/skills/instruction-videos/brand/fonts'
  copyFileSync(`${brand}/azoft-sans.ttf`, `${OUT}/assets/fonts/azoft-sans-400.ttf`)
  copyFileSync(`${brand}/azoft-sans-bold.ttf`, `${OUT}/assets/fonts/azoft-sans-700.ttf`)
  writeFileSync(`${OUT}/assets/fonts.css`, [
    "@font-face{font-family:'Azoft Sans';font-style:normal;font-weight:400;font-display:swap;src:url('fonts/azoft-sans-400.ttf') format('truetype')}",
    "@font-face{font-family:'Azoft Sans';font-style:normal;font-weight:700;font-display:swap;src:url('fonts/azoft-sans-700.ttf') format('truetype')}",
    '',
  ].join('\n'))
  console.log('fallback to brand TTF:', err.message)
}
