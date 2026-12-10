import { create } from 'zustand'
import type { User, AuthState } from '@/shared/types'
import { deleteCookie } from '@/shared/lib/cookies'
import { persistActiveOrg, readActiveOrgId } from '@/shared/lib/activeOrg'
import { API_BASE_URL } from '@/shared/lib/api'
import { fetchWithRetry, setSessionExpiredHandler } from '@/shared/lib/apiClient'
import { getAuthHeaders } from '@/shared/lib/authHeaders'
import { useModulesStore } from '@/shared/store/modulesStore'
import { useOrgStore } from '@/shared/store/orgStore'

interface AuthStore extends AuthState {
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
  updateUser: (user: Partial<User>) => void
  checkAuth: () => Promise<void>
}

export const useAuthStore = create<AuthStore>()((set) => ({
  user: null,
  isAuthenticated: false,
  isImpersonated: false,
  isTestUser: false,
  realUserId: null,
  previewRole: null,
  viewOnly: false,
  realUserName: null,
  permissions: [],
  loading: true,
  checkAuth: async () => {
    try {
      const linkedOrgId = Number(new URLSearchParams(window.location.search).get('organizationId'))
      if (window.location.pathname === '/leader/timesheet' && Number.isInteger(linkedOrgId) && linkedOrgId > 0 && linkedOrgId !== readActiveOrgId()) {
        const orgResponse = await fetchWithRetry(`${API_BASE_URL}/organizations`, { credentials: 'include', headers: getAuthHeaders() })
        if (orgResponse.ok) {
          const organizations: { id: number }[] = await orgResponse.json()
          if (organizations.some(org => org.id === linkedOrgId)) {
            persistActiveOrg(linkedOrgId)
            useOrgStore.setState({ currentOrgId: linkedOrgId, loaded: false })
          }
        }
      }
      const response = await fetchWithRetry(`${API_BASE_URL}/auth/me`, {
        credentials: 'include',
        headers: getAuthHeaders(),
      })

      if (!response.ok) {
        deleteCookie('auth_token')
        set({ isAuthenticated: false, user: null, loading: false, isImpersonated: false, isTestUser: false, realUserId: null, previewRole: null, viewOnly: false, realUserName: null, permissions: [] })
        return
      }

      const data = await response.json()
      set({
        user: {
          id: data.id.toString(),
          email: data.email,
          firstName: data.firstName,
          lastName: data.lastName,
          middleName: data.middleName,
          position: data.position,
          department: data.department,
          departmentId: data.departmentId?.toString(),
          managesDepartment: data.managesDepartment === true,
          phone: data.phone,
          birthDate: data.birthDate,
          hireDate: data.hireDate,
          status: data.status,
          role: data.role,
          managerId: data.managerId?.toString(),
          subordinates: data.subordinates?.map((id: number) => id.toString()),
          gender: data.gender,
          avatar: data.avatar,
        },
        isAuthenticated: true,
        isImpersonated: !!data.isImpersonated,
        isTestUser: !!data.isTestUser,
        realUserId: data.realUserId ?? null,
        previewRole: data.previewRole ?? null,
        viewOnly: !!data.viewOnly,
        realUserName: data.realUserName ?? null,
        permissions: Array.isArray(data.permissions) ? data.permissions : [],
        loading: false,
      })
      useModulesStore.getState().fetchModules()
      useOrgStore.getState().fetchOrgs()
    } catch (error) {
      deleteCookie('auth_token')
      set({ isAuthenticated: false, user: null, loading: false, isImpersonated: false, isTestUser: false, realUserId: null, previewRole: null, viewOnly: false, realUserName: null, permissions: [] })
    }
  },
  login: async (email: string, password: string) => {
    const response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    })

    if (!response.ok) {
      const error = await response.json()
      throw new Error(error.error || 'Неверный email или пароль')
    }

    const data = await response.json()

    set({
      user: {
        id: data.user.id.toString(),
        email: data.user.email,
        firstName: data.user.firstName,
        lastName: data.user.lastName,
        middleName: data.user.middleName,
        position: data.user.position,
        department: data.user.department,
        departmentId: data.user.departmentId?.toString(),
        phone: data.user.phone,
        birthDate: data.user.birthDate,
        hireDate: data.user.hireDate,
        status: data.user.status,
        role: data.user.role,
        managerId: data.user.managerId?.toString(),
        subordinates: data.user.subordinates?.map((id: number) => id.toString()),
        gender: data.user.gender,
        avatar: data.user.avatar,
      },
      isAuthenticated: true,
    })
    useModulesStore.getState().fetchModules()
    useOrgStore.getState().fetchOrgs()
    useAuthStore.getState().checkAuth()
  },
  logout: async () => {
    set({
      user: null,
      isAuthenticated: false,
      isImpersonated: false,
      isTestUser: false,
      realUserId: null,
      previewRole: null,
      viewOnly: false,
      realUserName: null,
      permissions: [],
    })
    deleteCookie('auth_token')
    try {
      const res = await fetch(`${API_BASE_URL}/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
      })
      if (res.ok) {
        const data = await res.json()
        if (data.logoutUrl) {
          window.location.href = data.logoutUrl
          return
        }
      }
    } catch {
      // ignore
    }
  },
  updateUser: (updates: Partial<User>) => {
    set((state) => ({
      user: state.user ? { ...state.user, ...updates } : null,
    }))
  },
}))

let verifyingSession = false

setSessionExpiredHandler(async () => {
  if (verifyingSession || !useAuthStore.getState().isAuthenticated) return
  verifyingSession = true
  try {
    const res = await fetch(`${API_BASE_URL}/auth/me`, {
      credentials: 'include',
      headers: getAuthHeaders(),
    })
    if (res.status !== 401) return
    deleteCookie('auth_token')
    useAuthStore.setState({ isAuthenticated: false, user: null, loading: false, isImpersonated: false, isTestUser: false, realUserId: null, previewRole: null, viewOnly: false, realUserName: null, permissions: [] })
  } catch {
    return
  } finally {
    verifyingSession = false
  }
})

if (typeof window !== 'undefined') {
  window.addEventListener('org-changed', () => {
    if (useAuthStore.getState().isAuthenticated) useAuthStore.getState().checkAuth()
  })
}
