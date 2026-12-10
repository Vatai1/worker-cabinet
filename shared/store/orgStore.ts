import { create } from 'zustand'
import { apiGet, apiPut } from '@/shared/lib/apiClient'
import { persistActiveOrg, readActiveOrgId } from '@/shared/lib/activeOrg'

export interface Organization {
  id: number
  name: string
  parent_id: number | null
  is_pinned: boolean
  slug: string
  inn?: string
  logo_s3_key?: string
  org_role: string
  is_active: boolean
}

interface OrgStore {
  organizations: Organization[]
  currentOrgId: number | null
  loaded: boolean
  loading: boolean
  error: string | null
  fetchOrgs: (force?: boolean) => Promise<void>
  setCurrentOrg: (id: number) => void
  setOrgPinned: (id: number, pinned: boolean) => Promise<void>
  currentOrg: () => Organization | null
}

export const useOrgStore = create<OrgStore>((set, get) => ({
  organizations: [],
  currentOrgId: readActiveOrgId(),
  loaded: false,
  loading: false,
  error: null,

  fetchOrgs: async (force = false) => {
    if (get().loading) return
    if (!force && get().loaded) return
    set({ loading: true, error: null })
    try {
      const orgs = await apiGet<Organization[]>('/organizations')
      const currentId = get().currentOrgId
      if (orgs.length > 0 && !orgs.some(o => o.id === currentId)) {
        persistActiveOrg(orgs[0].id)
        set({ organizations: orgs, currentOrgId: orgs[0].id, loading: false, loaded: true })
      } else {
        set({ organizations: orgs, loading: false, loaded: true })
      }
    } catch (e) {
      set({ error: e instanceof Error && e.message ? e.message : 'Ошибка загрузки организаций', loading: false })
    }
  },

  setOrgPinned: async (id, pinned) => {
    const result = await apiPut<{ id: number; is_pinned: boolean }>(`/organizations/${id}/pin`, { is_pinned: pinned })
    set(state => ({ organizations: state.organizations.map(org => org.id === id ? { ...org, is_pinned: result.is_pinned } : org) }))
  },

  setCurrentOrg: (id: number) => {
    persistActiveOrg(id)
    set({ currentOrgId: id })
    window.location.reload()
  },

  currentOrg: () => {
    const { organizations, currentOrgId } = get()
    return organizations.find(o => o.id === currentOrgId) || null
  },
}))
