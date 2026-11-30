import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { validateRelease } from './validation.js'

const OCI_INDEX = 'application/vnd.oci.image.index.v1+json'
export const RELEASE_TAG = 'release-current'
export const RELEASE_ANNOTATION = 'org.worker-cabinet.release'
const DIGEST = /^sha256:[a-f0-9]{64}$/
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function compareVersions(a, b) {
  const [leftMain, ...leftSuffix] = a.split('-')
  const [rightMain, ...rightSuffix] = b.split('-')
  const left = leftMain.split('.').map(BigInt)
  const right = rightMain.split('.').map(BigInt)
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] > right[index] ? -1 : 1
  if (!leftSuffix.length || !rightSuffix.length) return leftSuffix.length === rightSuffix.length ? 0 : leftSuffix.length ? 1 : -1
  const leftPre = leftSuffix.join('-').split('.')
  const rightPre = rightSuffix.join('-').split('.')
  for (let index = 0; index < Math.max(leftPre.length, rightPre.length); index++) {
    if (leftPre[index] === rightPre[index]) continue
    if (leftPre[index] === undefined || rightPre[index] === undefined) return leftPre[index] === undefined ? 1 : -1
    const leftNumeric = /^\d+$/.test(leftPre[index])
    const rightNumeric = /^\d+$/.test(rightPre[index])
    if (leftNumeric !== rightNumeric) return leftNumeric ? 1 : -1
    if (leftNumeric) return BigInt(leftPre[index]) > BigInt(rightPre[index]) ? -1 : 1
    return leftPre[index] > rightPre[index] ? -1 : 1
  }
  return 0
}

export function repositoryPath(repository) {
  if (typeof repository !== 'string' || !/^[a-z0-9][a-z0-9./:_-]+$/.test(repository) || repository.includes('@') || repository.includes('..')) throw new Error('Некорректный репозиторий образов')
  const parts = repository.split('/')
  if (parts.length > 1 && (parts[0].includes('.') || parts[0].includes(':') || parts[0] === 'localhost')) parts.shift()
  if (parts.some(part => !/^[a-z0-9][a-z0-9._-]*$/.test(part))) throw new Error('Некорректный путь репозитория')
  return parts.length === 1 ? `library/${parts[0]}` : parts.join('/')
}

export function registryServer(repository) {
  const first = repository.split('/')[0]
  if (['docker.io', 'index.docker.io', 'registry-1.docker.io'].includes(first)) return 'docker.io'
  return first.includes('.') || first.includes(':') || first === 'localhost' ? first : 'docker.io'
}

export function registryOrigin(repository) {
  const server = registryServer(repository)
  return server === 'docker.io' ? 'https://registry-1.docker.io' : `https://${server}`
}

async function bytes(response, limit = 65536) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > limit) throw new Error('Слишком большой ответ реестра образов')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function checkedJson(data, digest) {
  if (digest && (!DIGEST.test(digest) || `sha256:${createHash('sha256').update(data).digest('hex')}` !== digest)) throw new Error('Контрольная сумма данных реестра не совпадает')
  return JSON.parse(data.toString('utf8'))
}

export class RegistryClient {
  constructor({ url, username = '', password = '', allowHttp = false, authOrigins = [], platform = 'linux/amd64', fetchImpl = fetch, signal }) {
    this.base = new URL(url.endsWith('/') ? url : `${url}/`)
    if (!['https:', 'http:'].includes(this.base.protocol) || (this.base.protocol === 'http:' && !allowHttp) || this.base.username || this.base.password || this.base.search || this.base.hash) throw new Error('Некорректный адрес Docker Registry; для HTTP требуется явное разрешение')
    if (!/^linux\/(amd64|arm64)$/.test(platform)) throw new Error('Некорректная платформа для поиска версий')
    this.basic = username ? `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` : undefined
    this.authOrigins = new Set([this.base.origin, ...authOrigins])
    if (this.base.hostname === 'registry-1.docker.io') this.authOrigins.add('https://auth.docker.io')
    this.platform = platform
    this.fetch = fetchImpl
    this.signal = signal
    this.token = null
    this.pendingAuth = null
    this.retryAt = 0
  }

  async request(url, headers) {
    const timeout = AbortSignal.timeout(15000)
    const signal = this.signal ? AbortSignal.any([this.signal, timeout]) : timeout
    const response = await this.fetch(url, { headers, redirect: 'manual', signal })
    if (response.ok || response.status === 401) return response
    const status = response.status
    if (status === 429) {
      const header = response.headers.get('retry-after')
      const now = Date.now()
      const retryAt = /^\d+$/.test(header || '') ? now + Number(header) * 1000 : Date.parse(header)
      this.retryAt = Number.isFinite(retryAt) && retryAt > now ? retryAt : now + 300000
    }
    await response.body?.cancel()
    throw Object.assign(new Error('Docker Registry недоступен или отказал в запросе'), { status })
  }

  readChallenge(header, repository) {
    if (!/^Bearer\s/i.test(header)) throw Object.assign(new Error('Не удалось авторизоваться в Docker Registry'), { status: 401 })
    const fields = Object.fromEntries([...header.matchAll(/([a-z_]+)="([^"]*)"/gi)].map(match => [match[1].toLowerCase(), match[2]]))
    const realm = new URL(fields.realm)
    if (!this.authOrigins.has(realm.origin) || (realm.protocol !== 'https:' && realm.origin !== this.base.origin) || realm.username || realm.password) throw new Error('Сервер авторизации реестра не разрешён')
    realm.searchParams.set('scope', `repository:${repository}:pull`)
    if (fields.service) realm.searchParams.set('service', fields.service)
    return realm
  }

  async refreshToken() {
    const response = await this.request(this.pendingAuth, this.basic ? { Authorization: this.basic } : {})
    if (!response.ok) {
      await response.body?.cancel()
      throw Object.assign(new Error('Ошибка авторизации в Docker Registry'), { status: response.status })
    }
    const result = checkedJson(await bytes(response))
    const token = result.token || result.access_token
    if (typeof token !== 'string' || !token || token.length > 32768) throw new Error('Реестр не вернул токен доступа')
    this.token = token
    this.pendingAuth = null
  }

  async readRelease(repositories) {
    if (Date.now() < this.retryAt) return null
    if (this.pendingAuth) {
      await this.refreshToken()
      return null
    }

    const repository = repositoryPath(repositories.frontend)
    const url = new URL(`v2/${repository}/manifests/${RELEASE_TAG}`, this.base)
    const authorization = this.token ? `Bearer ${this.token}` : this.basic
    const headers = { Accept: OCI_INDEX, 'Cache-Control': 'no-cache' }
    if (authorization) headers.Authorization = authorization
    const response = await this.request(url, headers)
    if (response.status === 401) {
      const challenge = response.headers.get('www-authenticate') || ''
      await response.body?.cancel()
      this.pendingAuth = this.readChallenge(challenge, repository)
      this.token = null
      return null
    }

    const index = checkedJson(await bytes(response), response.headers.get('docker-content-digest'))
    const annotation = index?.annotations?.[RELEASE_ANNOTATION]
    if (index?.schemaVersion !== 2 || index.mediaType !== OCI_INDEX || typeof annotation !== 'string') throw new Error('В реестре отсутствуют метаданные релиза')
    const release = JSON.parse(annotation)
    if (typeof release?.version !== 'string' || release.version.length > 100 || !VERSION.test(release.version) || release.platform !== this.platform || !Array.isArray(index.manifests) || !index.manifests.some(({ platform }) => `${platform?.os}/${platform?.architecture}` === this.platform)) throw new Error('В индексе нет релиза для выбранной платформы')
    const resolved = { version: release.version, commit: release.commit }
    for (const role of ['frontend', 'backend']) {
      const [source, digest, extra] = String(release[role] || '').split('@')
      if (extra !== undefined || !DIGEST.test(digest || '') || repositoryPath(source) !== repositoryPath(repositories[role])) throw new Error('Образ релиза не соответствует настроенному репозиторию')
      resolved[role] = `${repositories[role]}@${digest}`
    }
    return validateRelease(resolved, repositories)
  }
}

export async function dockerCredentials(env, repository) {
  if (env.DEPLOY_REGISTRY_USERNAME) return { username: env.DEPLOY_REGISTRY_USERNAME, password: env.DEPLOY_REGISTRY_PASSWORD || '' }
  const host = new URL(env.DEPLOY_REGISTRY_URL || registryOrigin(repository)).host
  let config
  try { config = JSON.parse(await readFile(path.join(env.DOCKER_CONFIG || '/root/.docker', 'config.json'), 'utf8')) } catch { return {} }
  const entry = config.auths?.[registryServer(repository)] || config.auths?.[host] || (host === 'registry-1.docker.io' ? config.auths?.['https://index.docker.io/v1/'] : null)
  if (!entry?.auth) return {}
  const decoded = Buffer.from(entry.auth, 'base64').toString('utf8')
  const index = decoded.indexOf(':')
  return index < 0 ? {} : { username: decoded.slice(0, index), password: decoded.slice(index + 1) }
}
