import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const [version, changelogPath = 'CHANGELOG.md'] = process.argv.slice(2)
if (!version) {
  console.error('Использование: release-changelog.mjs <версия> [путь к CHANGELOG.md]')
  process.exit(1)
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const lastRelease = git('log', '-1', '--format=%H', '--grep=chore: bump version to')
const range = lastRelease ? `${lastRelease}..HEAD` : 'HEAD'
const subjects = git('log', '--no-merges', '--format=%s', range).split('\n').filter(Boolean)

const CONVENTIONAL = /^(\w+)(?:\(([^)]+)\))?!?:\s+(.+)$/
const RELEASE_COMMIT = /^chore: (bump version|release)/
const groups = { feat: [], fix: [], other: [] }
for (const subject of subjects) {
  if (RELEASE_COMMIT.test(subject)) continue
  const match = CONVENTIONAL.exec(subject)
  if (!match) {
    groups.other.push(subject)
    continue
  }
  const [, type, scope, description] = match
  const line = scope ? `${scope}: ${description}` : description
  groups[type === 'feat' ? 'feat' : type === 'fix' ? 'fix' : 'other'].push(line)
}

const lines = readFileSync(changelogPath, 'utf8').split('\n')
const unreleasedAt = lines.indexOf('## Unreleased')
let unreleased = []
let restAt = lines.findIndex((line) => line.startsWith('## '))
if (unreleasedAt !== -1) {
  restAt = unreleasedAt + 1
  while (restAt < lines.length && !lines[restAt].startsWith('## ')) restAt += 1
  unreleased = lines.slice(unreleasedAt + 1, restAt).filter((line) => line.trim() !== '')
}
if (restAt === -1) restAt = lines.length

const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Sakhalin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const out = ['# Changelog', '', '## Unreleased', '', `## ${version} — ${date}`, ...unreleased]
const titles = { feat: 'Новое', fix: 'Исправления', other: 'Прочее' }
for (const key of ['feat', 'fix', 'other']) {
  if (!groups[key].length) continue
  out.push('', `### ${titles[key]}`, ...groups[key].map((line) => `- ${line}`))
}
out.push('', ...lines.slice(restAt))
writeFileSync(changelogPath, out.join('\n'))
console.log(out.slice(0, out.length - lines.slice(restAt).length).join('\n'))
