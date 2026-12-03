import { query } from '../config/database.js'

const LAW_HOLIDAYS = ['01-01', '01-02', '01-03', '01-04', '01-05', '01-06', '01-07', '01-08', '02-23', '03-08', '05-01', '05-09', '06-12', '11-04']
const CACHE_TTL_MS = 10 * 60 * 1000

let cache = null
let cacheLoadedAt = 0

export async function preloadWorkingCalendar(db = { query }) {
  if (cache && Date.now() - cacheLoadedAt < CACHE_TTL_MS) return cache
  const { rows } = await db.query('SELECT day, year, kind FROM calendar_holidays')
  cache = {
    kinds: new Map(rows.map(row => [row.day, row.kind])),
    years: new Set(rows.map(row => row.year)),
  }
  cacheLoadedAt = Date.now()
  return cache
}

export function clearWorkingCalendarCache() {
  cache = null
  cacheLoadedAt = 0
}

function resolveKind(day) {
  return cache && cache.years.has(Number(day.slice(0, 4)))
    ? cache.kinds.get(day)
    : LAW_HOLIDAYS.includes(day.slice(5)) ? 'holiday' : undefined
}

export function isNonWorkingDay(day) {
  const kind = resolveKind(day)
  if (kind === 'holiday' || kind === 'transfer') return true
  const weekday = new Date(day).getUTCDay()
  return (weekday === 0 || weekday === 6) && kind !== 'shortened'
}

export function isHolidayDay(day) {
  return resolveKind(day) === 'holiday'
}

export async function getWorkingCalendar(from, to, db = { query }) {
  const { rows } = await db.query('SELECT day, kind FROM calendar_holidays WHERE day BETWEEN $1 AND $2', [from, to])
  const byDay = new Map(rows.map(r => [r.day, r.kind]))
  const { rows: years } = await db.query(
    'SELECT DISTINCT year FROM calendar_holidays WHERE year BETWEEN $1 AND $2',
    [Number(from.slice(0, 4)), Number(to.slice(0, 4))]
  )
  const loadedYears = new Set(years.map(r => r.year))
  const getKind = day => loadedYears.has(Number(day.slice(0, 4)))
    ? byDay.get(day)
    : LAW_HOLIDAYS.includes(day.slice(5)) ? 'holiday' : undefined

  return {
    isHoliday: day => getKind(day) === 'holiday',
    isNonWorking: day => {
      const kind = getKind(day)
      const weekday = new Date(day).getUTCDay()
      return kind === 'holiday' || kind === 'transfer' || ((weekday === 0 || weekday === 6) && kind !== 'shortened')
    },
  }
}
