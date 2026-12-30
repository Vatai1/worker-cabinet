import { readFileSync } from 'node:fs'

for (const file of process.argv.slice(2)) {
  const html = readFileSync(file, 'utf8')
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])
  let ok = 0
  blocks.forEach((block, i) => {
    try { new Function(block); ok++ } catch (err) { console.log(`${file} script ${i}: ${err.message}`) }
  })
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1])
  const open = (styles.join('').match(/{/g) || []).length
  const close = (styles.join('').match(/}/g) || []).length
  console.log(`${file}: scripts ${ok}/${blocks.length} parse, css braces ${open}/${close}, stylesheets ${styles.length}`)
}
