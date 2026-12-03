import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useNavigation } from './Sidebar'
import { useAuthStore } from '@/core/auth/store/authStore'
import { useModulesStore } from '@/shared/store/modulesStore'

vi.hoisted(() => {
  window.matchMedia = window.matchMedia || ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    dispatchEvent: () => false,
  }))
})

const orgState = vi.hoisted(() => ({ role: null as string | null }))

vi.mock('@/shared/store/orgStore', () => ({
  useOrgStore: (selector: (s: { currentOrg: () => { org_role: string } | null }) => unknown) =>
    selector({ currentOrg: () => (orgState.role ? { org_role: orgState.role } : null) }),
}))

vi.mock('@/shared/store/inventorySectionsStore', () => ({
  useInventorySectionsStore: (selector: (s: { sections: unknown[]; fetch: () => Promise<void> }) => unknown) =>
    selector({ sections: [], fetch: vi.fn() }),
}))

const findItems = (items: ReturnType<typeof useNavigation>, name: string) => items.filter((item) => item.name === name)

describe('Навигация сайдбара', () => {
  beforeEach(() => {
    orgState.role = null
    useAuthStore.setState({ user: null, permissions: [], previewRole: null })
    useModulesStore.setState({ modulesLoaded: true, isModuleEnabled: () => true })
  })

  it('настройки системы — группа внутри «Глобальные настройки» с подразделом «Уведомления»', () => {
    useAuthStore.setState({
      user: { id: '1', role: 'superadmin', firstName: 'А', lastName: 'Б', managesDepartment: false } as never,
      permissions: ['admin:settings'],
    })
    const { result } = renderHook(() => useNavigation())
    const groups = findItems(result.current, 'Настройки системы')
    expect(groups).toHaveLength(2)
    const global = groups.find((item) => item.section === 'Глобальные настройки')
    expect(global?.children).toEqual(expect.arrayContaining([
      { name: 'Уведомления', href: '/admin/global?tab=notification-templates' },
      { name: 'Общие', href: '/admin/global?tab=settings' },
    ]))
    const org = groups.find((item) => item.section === 'Настройки организации')
    expect(org?.children).toEqual([{ name: 'Общие', href: '/admin/org?tab=settings' }])
    expect(findItems(result.current, 'Конструктор уведомлений')).toHaveLength(0)
  })

  it('администратор учреждения видит группу без подраздела «Уведомления»', () => {
    orgState.role = 'admin'
    useAuthStore.setState({
      user: { id: '2', role: 'admin', firstName: 'А', lastName: 'Б', managesDepartment: false } as never,
      permissions: ['admin:settings', 'admin:access'],
    })
    const { result } = renderHook(() => useNavigation())
    const groups = findItems(result.current, 'Настройки системы')
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ section: 'Настройки организации' })
    expect(groups[0].children?.some((child) => child.name === 'Уведомления')).toBeFalsy()
  })

  it('не показывает настройки системы обычному работнику', () => {
    useAuthStore.setState({
      user: { id: '3', role: 'employee', firstName: 'А', lastName: 'Б', managesDepartment: false } as never,
      permissions: [],
    })
    const { result } = renderHook(() => useNavigation())
    expect(findItems(result.current, 'Настройки системы')).toHaveLength(0)
  })

  it('добавляет вкладку обладателю admin:access без роли администратора', () => {
    useAuthStore.setState({
      user: { id: '4', role: 'hr', firstName: 'А', lastName: 'Б', managesDepartment: false } as never,
      permissions: ['admin:access', 'admin:settings'],
    })
    const { result } = renderHook(() => useNavigation())
    expect(findItems(result.current, 'Настройки системы')).toHaveLength(1)
  })
})
