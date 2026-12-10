import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/apiClient', () => ({ apiGet: vi.fn(), apiPut: vi.fn() }))

function stubStorage() {
  const backing = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => void backing.set(key, value),
    removeItem: (key: string) => void backing.delete(key),
    clear: () => void backing.clear(),
  })
  return backing
}

beforeEach(() => {
  document.cookie = 'active_org_id=; path=/; Max-Age=0'
  stubStorage()
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function freshStore() {
  vi.resetModules()
  return import('./orgStore')
}

function setCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/`
}

describe('Сохранение выбранной организации', () => {
  it('подхватывает организацию из localStorage, когда cookie потерян', async () => {
    window.localStorage.setItem('activeOrgId', '5')
    const { useOrgStore } = await freshStore()
    expect(useOrgStore.getState().currentOrgId).toBe(5)
  })

  it('восстанавливает cookie из localStorage для контекста организации на сервере', async () => {
    window.localStorage.setItem('activeOrgId', '5')
    await freshStore()
    expect(document.cookie).toContain('active_org_id=5')
  })

  it('отдаёт приоритет cookie, когда есть оба значения', async () => {
    window.localStorage.setItem('activeOrgId', '5')
    setCookie('active_org_id', '7')
    const { useOrgStore } = await freshStore()
    expect(useOrgStore.getState().currentOrgId).toBe(7)
  })

  it('сохраняет выбранную организацию в cookie и localStorage', async () => {
    const { useOrgStore } = await freshStore()
    useOrgStore.getState().setCurrentOrg(9)
    expect(useOrgStore.getState().currentOrgId).toBe(9)
    expect(window.localStorage.getItem('activeOrgId')).toBe('9')
    expect(document.cookie).toContain('active_org_id=9')
  })

  it('не сбрасывает сохранённую организацию, если она есть в списке', async () => {
    window.localStorage.setItem('activeOrgId', '5')
    const { apiGet } = await import('@/shared/lib/apiClient')
    vi.mocked(apiGet).mockResolvedValue([
      { id: 5, name: 'Первая', is_pinned: false, parent_id: null, slug: 'first', org_role: 'admin', is_active: true },
      { id: 3, name: 'Вторая', is_pinned: false, parent_id: null, slug: 'second', org_role: 'admin', is_active: true },
    ])
    const { useOrgStore } = await freshStore()
    await useOrgStore.getState().fetchOrgs()
    expect(useOrgStore.getState().currentOrgId).toBe(5)
  })

  it('сбрасывает на первую организацию и обновляет localStorage, если сохранённой нет в списке', async () => {
    window.localStorage.setItem('activeOrgId', '99')
    const { apiGet } = await import('@/shared/lib/apiClient')
    vi.mocked(apiGet).mockResolvedValue([
      { id: 3, name: 'Вторая', is_pinned: false, parent_id: null, slug: 'second', org_role: 'admin', is_active: true },
    ])
    const { useOrgStore } = await freshStore()
    await useOrgStore.getState().fetchOrgs()
    expect(useOrgStore.getState().currentOrgId).toBe(3)
    expect(window.localStorage.getItem('activeOrgId')).toBe('3')
    expect(document.cookie).toContain('active_org_id=3')
  })
})
