import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { RELEASE_ANNOTATION, RELEASE_TAG } from '../../backend/src/deployment/registry.js'
import { validateRelease } from '../../backend/src/deployment/validation.js'

const [version, commit, frontend, backend, destination, platform = 'linux/amd64', dryRun] = process.argv.slice(2)
if (!destination || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) || !/^linux\/(amd64|arm64)$/.test(platform) || (dryRun !== undefined && dryRun !== '--dry-run')) {
  throw new Error('Укажите стабильную версию, коммит, репозитории фронтенда и бэкенда, путь к манифесту и платформу')
}

const inspect = image => {
  const format = '{"manifest":{{json .Manifest}},"image":{{json .Image}}}'
  const metadata = JSON.parse(execFileSync('docker', ['buildx', 'imagetools', 'inspect', '--format', format, `${image}:${version}`], { encoding: 'utf8', timeout: 120000 }))
  const config = metadata.image?.[platform] ?? metadata.image
  const labels = config?.config?.Labels
  if (`${config?.os}/${config?.architecture}` !== platform || labels?.['org.opencontainers.image.version'] !== version || labels?.['org.opencontainers.image.revision'] !== commit) {
    throw new Error(`Версия, коммит или платформа образа ${image} не совпадают с релизом`)
  }
  const digest = metadata.manifest?.digest
  if (!/^sha256:[a-f0-9]{64}$/.test(digest || '')) throw new Error('Не удалось получить digest опубликованного образа')
  return `${image}@${digest}`
}

const release = validateRelease({ version, commit, frontend: inspect(frontend), backend: inspect(backend) }, { frontend, backend })
const args = [
  'buildx', 'imagetools', 'create',
  '--annotation', `index:${RELEASE_ANNOTATION}=${JSON.stringify({ ...release, platform })}`,
  '--tag', `${frontend}:${RELEASE_TAG}`,
  ...(dryRun ? [dryRun] : []),
  release.frontend,
]

if (!dryRun) {
  await mkdir(path.dirname(destination), { recursive: true })
  const data = `${JSON.stringify(release, null, 2)}\n`
  try {
    await writeFile(destination, data, { flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST' || await readFile(destination, 'utf8') !== data) throw error
  }
  console.log(`Манифест релиза сохранён: ${destination}`)
}

execFileSync('docker', args, { stdio: 'inherit', timeout: 120000 })
