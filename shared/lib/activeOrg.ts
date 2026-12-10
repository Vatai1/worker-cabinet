import { getCookie, setCookie } from './cookies'
import { readLocalPref, writeLocalPref } from './localPrefs'

const COOKIE_KEY = 'active_org_id'
const STORAGE_KEY = 'activeOrgId'

export function readActiveOrgId(): number | null {
  const cookieValue = getCookie(COOKIE_KEY)
  const stored = cookieValue ?? readLocalPref(STORAGE_KEY)
  if (stored === null) return null
  const id = parseInt(stored, 10)
  if (!Number.isInteger(id) || id <= 0) return null
  if (cookieValue === null) setCookie(COOKIE_KEY, String(id))
  return id
}

export function persistActiveOrg(id: number): void {
  setCookie(COOKIE_KEY, String(id))
  writeLocalPref(STORAGE_KEY, String(id))
}
