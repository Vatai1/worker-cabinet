import TIMESHEET_CODES from '../../backend/src/lib/timesheetCodes.json'

export { TIMESHEET_CODES }
export const ATTENDANCE_CODES = TIMESHEET_CODES.filter(item => item.manual !== false)
export const MINUTE_CODES = TIMESHEET_CODES.filter(item => item.minutes).map(item => item.code)

export const POPULAR_CODES = ['Я', 'НН', 'Б', 'О', 'К', 'РП']

export function sortByPopularity<T extends { code: string }>(codes: T[]): T[] {
  return [...codes].sort((a, b) => {
    const rankA = POPULAR_CODES.indexOf(a.code)
    const rankB = POPULAR_CODES.indexOf(b.code)
    return (rankA === -1 ? POPULAR_CODES.length : rankA) - (rankB === -1 ? POPULAR_CODES.length : rankB)
  })
}

export const CODE_COLORS: Record<string, string> = {
  'Я':  'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  'О':  'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  'ОУ': 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300',
  'Р':  'bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-300',
  'ОЗ': 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  'ДО': 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  'НВ': 'bg-teal-100 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  'К':  'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300',
  'Б':  'bg-yellow-100 text-yellow-700 dark:bg-yellow-950 dark:text-yellow-300',
  'НН': 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  'Н':  'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300',
  'С':  'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  'РП': 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  'ФК': 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
  'П':  'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  'В':  'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  'Г':  'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  'ВУ': 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300',
  'ОН': 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
  'Ц':  'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300',
  'А':  'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  'КР': 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-950 dark:text-fuchsia-300',
}
