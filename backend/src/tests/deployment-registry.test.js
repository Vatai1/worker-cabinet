import { it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { RegistryClient, RELEASE_ANNOTATION, compareVersions, repositoryPath, registryServer, registryOrigin } from '../deployment/registry.js'

const repositories = { frontend: 'example/frontend', backend: 'example/backend' }
const frontendDigest = `sha256:${'a'.repeat(64)}`
const backendDigest = `sha256:${'b'.repeat(64)}`
const release = {
  version: '2.4.70',
  commit: '58ff2cf',
  frontend: `example/frontend@${frontendDigest}`,
  backend: `example/backend@${backendDigest}`,
}
const manifestPath = '/docker/v2/example/frontend/manifests/release-current'

function manifest(data = release, { architecture = 'amd64', wrongHash = false, annotation = true } = {}) {
  const body = JSON.stringify({
    schemaVersion: 2,
    mediaType: 'application/vnd.oci.image.index.v1+json',
    manifests: [{ digest: frontendDigest, platform: { os: 'linux', architecture } }],
    annotations: annotation ? { [RELEASE_ANNOTATION]: JSON.stringify({ ...data, platform: `linux/${architecture}` }) } : {},
  })
  const digest = `sha256:${createHash('sha256').update(body).digest('hex')}`
  return new Response(body, { headers: { 'docker-content-digest': wrongHash ? backendDigest : digest } })
}

function fixture(respond, options = {}) {
  const calls = []
  const client = new RegistryClient({
    url: 'https://registry.example/docker/',
    ...options,
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return respond(url, init, calls.length)
    },
  })
  return { client, calls }
}

it('за один запрос к индексу получает версию и пару образов без чтения тегов или слоёв', async () => {
  const { client, calls } = fixture(() => manifest())
  assert.deepEqual(await client.readRelease(repositories), release)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url.pathname, manifestPath)
  assert.equal(calls[0].init.headers['Cache-Control'], 'no-cache')
})

it('подставляет настроенный адрес зеркала в обе ссылки на образ', async () => {
  const { client, calls } = fixture(() => manifest())
  const mirror = { frontend: 'registry.example:5000/example/frontend', backend: 'registry.example:5000/example/backend' }
  assert.deepEqual(await client.readRelease(mirror), {
    ...release,
    frontend: `${mirror.frontend}@${frontendDigest}`,
    backend: `${mirror.backend}@${backendDigest}`,
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url.pathname, manifestPath)
})

it('передаёт Basic при первом запросе и не переходит по перенаправлению', async () => {
  const { client, calls } = fixture(() => new Response(null, { status: 307, headers: { location: 'https://other.example/' } }), { username: 'test', password: 'private' })
  await assert.rejects(client.readRelease(repositories), { status: 307 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].init.headers.Authorization, 'Basic dGVzdDpwcml2YXRl')
  assert.equal(calls[0].init.redirect, 'manual')
})

it('разносит получение Bearer-токена и чтение индекса по отдельным вызовам', async () => {
  const { client, calls } = fixture((_url, init, count) => {
    if (count === 1) return new Response(null, { status: 401, headers: { 'www-authenticate': 'Bearer realm="https://registry.example/token",service="registry"' } })
    if (count === 2) return Response.json({ token: 'test-token' })
    assert.equal(init.headers.Authorization, 'Bearer test-token')
    return manifest()
  })
  assert.equal(await client.readRelease(repositories), null)
  assert.equal(calls.length, 1)
  assert.equal(await client.readRelease(repositories), null)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].url.pathname, '/token')
  assert.equal(calls[1].url.searchParams.get('scope'), 'repository:example/frontend:pull')
  assert.deepEqual(await client.readRelease(repositories), release)
  assert.deepEqual(await client.readRelease(repositories), release)
  assert.deepEqual(calls.map(call => call.url.pathname), [manifestPath, '/token', manifestPath, manifestPath])
})

it('не отправляет учётные данные на неразрешённый сервер авторизации', async () => {
  const { client, calls } = fixture(() => new Response(null, { status: 401, headers: { 'www-authenticate': 'Bearer realm="https://other.example/token"' } }))
  await assert.rejects(client.readRelease(repositories), /Сервер авторизации реестра не разрешён/)
  assert.equal(calls.length, 1)
})

it('соблюдает Retry-After и не обращается к реестру раньше указанного времени', async () => {
  const { client, calls } = fixture(() => new Response(null, { status: 429, headers: { 'retry-after': '120' } }))
  const before = Date.now()
  await assert.rejects(client.readRelease(repositories), { status: 429 })
  assert.ok(client.retryAt >= before + 120000)
  assert.equal(await client.readRelease(repositories), null)
  assert.equal(calls.length, 1)
})

it('не заменяет отсутствующий индекс обходом тегов', async () => {
  const { client, calls } = fixture(() => new Response(null, { status: 404 }))
  await assert.rejects(client.readRelease(repositories), { status: 404 })
  assert.equal(calls.length, 1)
})

it('отклоняет подменённый digest, неполный релиз, чужой репозиторий, prerelease и другую платформу', async () => {
  for (const response of [
    () => manifest(release, { wrongHash: true }),
    () => manifest(release, { annotation: false }),
    () => manifest({ ...release, backend: undefined }),
    () => manifest({ ...release, backend: `foreign/backend@${backendDigest}` }),
    () => manifest({ ...release, version: '2.4.70-rc.1' }),
    () => manifest(release, { architecture: 'arm64' }),
  ]) {
    const { client, calls } = fixture(response)
    await assert.rejects(client.readRelease(repositories))
    assert.equal(calls.length, 1)
  }
})

it('разбирает имена реестров и сортирует версии численно', () => {
  assert.throws(() => new RegistryClient({ url: 'http://registry.example' }))
  assert.throws(() => repositoryPath('registry.example/../private'))
  assert.equal(repositoryPath('nexus.example:5000/vatai12/worker-cabinet-backend'), 'vatai12/worker-cabinet-backend')
  assert.equal(registryServer('nexus.example:443/vatai12/backend'), 'nexus.example:443')
  assert.equal(registryOrigin('docker.io/vatai12/backend'), 'https://registry-1.docker.io')
  assert.equal(compareVersions('10.0.0', '2.99.999'), -1)
  assert.equal(compareVersions('2.4.10', '2.4.10-rc.1'), -1)
  assert.equal(compareVersions('2.4.10-rc.2', '2.4.10-rc.10'), 1)
})
