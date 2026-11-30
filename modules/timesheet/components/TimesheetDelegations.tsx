import { useEffect, useState } from 'react'
import { Button } from '@/shared/components/ui/Button'
import { SelectDropdown } from '@/shared/components/ui/SelectDropdown'
import { formatDate, getErrorMessage } from '@/shared/lib/utils'
import { apiDelete, apiGet, apiPost } from '@/shared/lib/apiClient'

interface Delegation {
  id: number
  employee_id: number
  name: string
  start_date: string
  end_date: string
}

interface DelegationData {
  candidates: { id: number; name: string }[]
  delegations: Delegation[]
}

export function TimesheetDelegations({ departmentId, onChanged }: { departmentId: number; onChanged: () => void }) {
  const [data, setData] = useState<DelegationData | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const path = `/timesheet/departments/${departmentId}/delegations`

  useEffect(() => {
    let active = true
    apiGet<DelegationData>(path)
      .then(result => { if (active) setData(result) })
      .catch(err => { if (active) setError(getErrorMessage(err)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [path])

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

  const canSave = Boolean(employeeId && start && end && start <= end)
  const inputClass = 'block w-full rounded-lg border border-border bg-background p-2 text-sm'

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4">
      {loading && <p role="status" className="text-sm text-muted-foreground">Загрузка назначений…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {data && <>
        {data.candidates.length > 0 ? <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
          event.preventDefault()
          if (!canSave || busy) return
          run(async () => {
            const created = await apiPost<Delegation>(path, { employee_id: Number(employeeId), start_date: start, end_date: end })
            setData(previous => previous && { ...previous, delegations: [...previous.delegations, created].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.id - b.id) })
            setEmployeeId('')
            setStart('')
            setEnd('')
          })
        }}>
          <div className="w-full space-y-1 text-sm sm:w-64">
            <span>Сотрудник</span>
            <SelectDropdown
              aria-label="Сотрудник для делегирования"
              placeholder="Выберите сотрудника отдела"
              options={data.candidates.map(candidate => ({ value: String(candidate.id), label: candidate.name }))}
              value={employeeId}
              onChange={setEmployeeId}
              disabled={busy}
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
        </form> : <p className="text-sm text-muted-foreground">Нет сотрудников, которым можно делегировать табель.</p>}
        {data.delegations.length ? <ul className="divide-y divide-border" aria-label="Назначения табеля">
          {data.delegations.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div>
              <p className="font-medium">{item.name}</p>
              <p className="text-muted-foreground">{formatDate(item.start_date)} — {formatDate(item.end_date)}</p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Отменить делегирование — ${item.name}`} onClick={() => run(async () => {
              await apiDelete(`${path}/${item.id}`)
              setData(previous => previous && { ...previous, delegations: previous.delegations.filter(delegation => delegation.id !== item.id) })
            })}>Отменить</Button>
          </li>)}
        </ul> : <p className="text-sm text-muted-foreground">Нет действующих или запланированных назначений.</p>}
      </>}
    </section>
  )
}
