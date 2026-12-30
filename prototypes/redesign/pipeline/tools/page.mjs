import { mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '/home/t.agapitov/worker-cabinet/node_modules/playwright/index.mjs'

const [file, out, width = '1440', height = '900', full = 'full'] = process.argv.slice(2)
mkdirSync(dirname(resolve(out)), { recursive: true })
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) }, locale: 'ru-RU' })
const problems = []
page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`))
page.on('requestfailed', (req) => problems.push(`requestfailed: ${req.url()}`))
await page.goto(/^https?:/.test(file) ? file : pathToFileURL(resolve(file)).href)
await page.evaluate(() => document.fonts.ready)
await page.waitForTimeout(400)
await page.screenshot({ path: out, fullPage: full === 'full' })
const broken = await page.evaluate(() => [...document.images].filter((img) => img.complete && img.naturalWidth === 0).map((img) => img.getAttribute('src')))
if (broken.length) problems.push(`broken images (${broken.length}): ${broken.slice(0, 4).join(', ')}`)
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
if (overflow > 0) problems.push(`horizontal overflow: ${overflow}px`)
console.log(problems.length ? problems.join('\n') : 'ok')
await browser.close()
