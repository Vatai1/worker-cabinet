import { useEffect, useState } from 'react'
import { Button } from '@/shared/components/ui/Button'
import { TableCard, TableEmptyRow, TableFrame, TableHeadRow, TableSearch, TableSkeleton, TD, TH, TR } from '@/shared/components/ui/DataTable'
import { SelectDropdown } from '@/shared/components/ui/SelectDropdown'
import { Users } from 'lucide-react'
import { formatDate, getErrorMessage } from '@/shared/lib/utils'
import { apiDelete, apiGet, apiPost } from '@/shared/lib/apiClient'

interface Delegation {
  id: number
  employee_id: number
  name: string
  department_id: number
  department_name: string
  start_date: string
  end_date: string
}

interface DelegationData {
  candidates: { id: number; name: string; position: string | null; department_name: string | null }[]
  departments: { id: number; name: string }[]
  delegations: Delegation[]
}

export function TimesheetDelegations({ onChanged }: { onChanged: () => void }) {
  const [data, setData] = useState<DelegationData | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    let active = true
    apiGet<DelegationData>('/timesheet/delegations')
      .then(result => { if (active) setData(result) })
      .catch(err => { if (active) setError(getErrorMessage(err)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  async function run(change: () => Promise<void>) {
    setError('')
    setBusy(true)
    try {
      await change()
      onChanged()
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const canSave = Boolean(employeeId && departmentId && start && end && start <= end)
  const inputClass = 'block w-full rounded-lg border border-border bg-background p-2 text-sm'
  const query = search.trim().toLocaleLowerCase('ru-RU')
  const rows = (data?.delegations ?? []).filter(item =>
    `${item.name} ${item.department_name}`.toLocaleLowerCase('ru-RU').includes(query)
  ).sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.department_name.localeCompare(b.department_name, 'ru') || a.start_date.localeCompare(b.start_date))

  return (
    <TableCard icon={Users} title="Назначения" subtitle="Действующие и запланированные делегирования табеля">
      {loading && <TableSkeleton />}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {data && <>
        {data.candidates.length > 0 && data.departments.length > 0 ? <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
          event.preventDefault()
          if (!canSave || busy) return
          run(async () => {
            const created = await apiPost<Delegation>(`/timesheet/departments/${departmentId}/delegations`, {
              employee_id: Number(employeeId), start_date: start, end_date: end,
            })
            setData(previous => previous && { ...previous, delegations: [...previous.delegations, created] })
            setEmployeeId('')
            setDepartmentId('')
            setStart('')
            setEnd('')
          })
        }}>
          <div className="w-full space-y-1 text-sm sm:w-64">
            <span>Сотрудник</span>
            <SelectDropdown
              aria-label="Сотрудник для делегирования"
              placeholder="Выберите сотрудника"
              options={data.candidates.map(candidate => ({
                value: String(candidate.id),
                label: [candidate.name, candidate.department_name, candidate.position].filter(Boolean).join(' · '),
                shortLabel: candidate.name,
              }))}
              searchable
              value={employeeId}
              onChange={setEmployeeId}
              disabled={busy}
              className="w-full"
            />
          </div>
          <div className="w-full space-y-1 text-sm sm:w-64">
            <span>Табель отдела</span>
            <SelectDropdown
              aria-label="Отдел для делегирования"
              placeholder="Выберите отдел"
              options={data.departments.map(department => ({ value: String(department.id), label: department.name }))}
              value={departmentId}
              onChange={setDepartmentId}
              disabled={busy || !employeeId}
              className="w-full"
            />
          </div>
          <label className="space-y-1 text-sm">Дата начала
            <input type="date" required min="2000-01-01" max="2100-12-31" value={start} disabled={busy} onChange={event => setStart(event.target.value)} className={inputClass} />
          </label>
          <label className="space-y-1 text-sm">Дата окончания
            <input type="date" required min={start || '2000-01-01'} max="2100-12-31" value={end} disabled={busy} onChange={event => setEnd(event.target.value)} className={inputClass} />
          </label>
          <Button type="submit" disabled={busy || !canSave}>Делегировать</Button>
        </form> : <p className="text-sm text-muted-foreground">{data.departments.length ? 'Нет доступных сотрудников.' : 'Нет доступных отделов.'}</p>}
        <TableSearch value={search} onChange={setSearch} placeholder="Поиск по ФИО или отделу" />
        <TableFrame>
          <thead>
            <TableHeadRow>
              <th scope="col" className={TH}>Сотрудник</th>
              <th scope="col" className={TH}>Табель отдела</th>
              <th scope="col" className={TH}>Дата начала</th>
              <th scope="col" className={TH}>Дата окончания</th>
              <th scope="col" className={TH}>Действия</th>
            </TableHeadRow>
          </thead>
          <tbody>
            {!rows.length && <TableEmptyRow colSpan={5} icon={Users} title={query ? 'Назначения не найдены' : 'Нет действующих или запланированных назначений'} />}
            {rows.map(item => (
              <tr key={item.id} className={TR}>
                <th scope="row" className={`${TD} text-left font-medium`}>{item.name}</th>
                <td className={TD}>{item.department_name}</td>
                <td className={`${TD} whitespace-nowrap`}>{formatDate(item.start_date)}</td>
                <td className={`${TD} whitespace-nowrap`}>{formatDate(item.end_date)}</td>
                <td className={TD}>
                  <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Отменить делегирование — ${item.name}, ${item.department_name}`} onClick={() => run(async () => {
                    await apiDelete(`/timesheet/departments/${item.department_id}/delegations/${item.id}`)
                    setData(previous => previous && { ...previous, delegations: previous.delegations.filter(delegation => delegation.id !== item.id) })
                  })}>Отменить</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      </>}
    </TableCard>
  )
}
