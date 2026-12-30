import { readFileSync, writeFileSync } from 'node:fs'

const [src, out] = process.argv.slice(2)
const SPRITE = '/home/t.agapitov/worker-cabinet/prototypes/redesign/assets/icons.svg.html'
const sprite = readFileSync(SPRITE, 'utf8').trim()
const html = readFileSync(src, 'utf8')
if (!html.includes('{{SPRITE}}')) {
  console.error('no {{SPRITE}} placeholder in source')
  process.exit(1)
}
writeFileSync(out, html.replace('{{SPRITE}}', sprite))
console.log(`assembled ${out}: ${(html.length / 1024).toFixed(1)} KB source + ${(sprite.length / 1024).toFixed(1)} KB sprite`)
