import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const ICONS = process.argv[2].split(',').map((s) => s.trim()).filter(Boolean)
const OUT = process.argv[3]
const DIR = '/home/t.agapitov/worker-cabinet/node_modules/lucide-react/dist/esm/icons'

const render = ([tag, attrs, children]) => {
  const props = Object.entries(attrs || {})
    .filter(([key]) => key !== 'key')
    .map(([key, value]) => ` ${key}="${value}"`)
    .join('')
  const inner = Array.isArray(children) ? children.map(render).join('') : ''
  return `<${tag}${props}>${inner}</${tag}>`
}

const parts = []
const missing = []
for (const name of ICONS) {
  const file = `${DIR}/${name}.js`
  if (!existsSync(file)) {
    missing.push(name)
    continue
  }
  const src = readFileSync(file, 'utf8')
  const start = src.indexOf('createLucideIcon(')
  const open = src.indexOf('[', start)
  const depth = src.indexOf('])', open)
  const literal = src.slice(open, depth + 1).replace(/\bkey:\s*"[^"]*",?/g, '')
  const nodes = new Function(`return ${literal}`)()
  parts.push(`<symbol id="i-${name}" viewBox="0 0 24 24">${nodes.map(render).join('')}</symbol>`)
}

mkdirSync(OUT.replace(/\/[^/]+$/, ''), { recursive: true })
writeFileSync(OUT, `<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">${parts.join('')}</svg>\n`)
console.log(`icons: ${parts.length}, missing: ${missing.join(', ') || 'none'}`)
console.log(parts.map((p) => p.match(/id="i-([a-z0-9-]+)"/)[1]).join(' '))
