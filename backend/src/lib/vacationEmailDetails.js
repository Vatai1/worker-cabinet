import { getWorkingCalendar } from './workingCalendar.js'

const DAY_MS = 86400000

export function addCalendarDays(day, amount) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + amount * DAY_MS).toISOString().slice(0, 10)
}

export async function prepareVacationEmailData({ userId, type, data, db }) {
  if (type !== 'vacation_status_changed' || data?.status !== 'approved' || !/^\d+$/.test(String(data.requestId || ''))) return data
  const { rows } = await db.query(
    `SELECT vr.start_date, vr.end_date, vr.duration, vt.code AS vacation_type_code, vt.name AS vacation_type_name
     FROM vacation_requests vr LEFT JOIN vacation_types vt ON vt.id = vr.vacation_type_id
     WHERE vr.id = $1 AND vr.user_id = $2`,
    [data.requestId, userId]
  )
  if (!rows.length) return data
  const request = rows[0]
  const start = request.start_date
  const end = request.end_date
  const calendar = await getWorkingCalendar(start, addCalendarDays(end, 60), db)
  const nonWorkingDays = []
  const holidays = []
  let workingDays = 0
  for (let day = start; day <= end; day = addCalendarDays(day, 1)) {
    if (calendar.isNonWorking(day)) nonWorkingDays.push(day)
    else workingDays++
    if (calendar.isHoliday(day)) holidays.push(day)
  }
  let returnDate = null
  for (let offset = 1; offset <= 60; offset++) {
    const day = addCalendarDays(end, offset)
    if (!calendar.isNonWorking(day)) {
      returnDate = day
      break
    }
  }
  return {
    ...data,
    vacationDetails: {
      startDate: start, endDate: end, days: request.duration, workingDays, nonWorkingDays, holidays, returnDate,
      vacationTypeCode: request.vacation_type_code, vacationTypeName: request.vacation_type_name,
    },
  }
}
