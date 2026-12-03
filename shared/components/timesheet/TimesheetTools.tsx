import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { TimesheetAuditLog } from '@/shared/components/timesheet/TimesheetAuditLog'
import { Button } from '@/shared/components/ui/Button'
import { SelectDropdown } from '@/shared/components/ui/SelectDropdown'
import { getAuthHeaders } from '@/shared/lib/authHeaders'
import { API_BASE_URL } from '@/shared/lib/api'
import { fetchWithRetry } from '@/shared/lib/apiClient'
import { getErrorMessage } from '@/shared/lib/utils'
import type { Timesheet } from './TimesheetGrid'

interface Props {
  sheet: Timesheet | null
  departmentId: number | null
  manage?: boolean
  journal?: boolean
  onChanged: (id?: number, year?: number, month?: number, departmentId?: number) => void
}
type ImportResult = Timesheet & { sheets?: Timesheet[]; assigned_staff_numbers?: number; error?: string }

export function TimesheetTools({ sheet, departmentId, manage = false, journal = false, onChanged }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [auditOpen, setAuditOpen] = useState(false)
  const [importScope, setImportScope] = useState('organization')

  useEffect(() => { setAuditOpen(false); setError('') }, [departmentId, sheet?.id])

  async function run(action: () => Promise<void>) {
    setBusy(true); setError('')
    try { await action() } catch (err) { setError(getErrorMessage(err)) } finally { setBusy(false) }
  }

  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      {sheet && !manage && <Button variant="outline" size="sm" onClick={() => setAuditOpen(value => !value)}>{auditOpen ? 'Закрыть журнал' : 'Журнал'}</Button>}
      {!journal && manage && <>
        <SelectDropdown
          aria-label="Область импорта табеля"
          options={[
            { value: 'organization', label: 'По отделам учреждения' },
            { value: 'department', label: 'В выбранный отдел', disabled: !departmentId },
          ]}
          value={importScope}
          disabled={busy}
          onChange={setImportScope}
        />
        <label className={`rounded-lg border border-border px-3 py-2 text-sm ${busy ? 'opacity-50' : 'cursor-pointer'}`}>
          Импорт 0504421 (XLSX)
          <input type="file" accept=".xlsx" disabled={busy || (importScope === 'department' && !departmentId)} className="sr-only" aria-label="Импорт формы 0504421" onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            run(async () => {
              const body = new FormData()
              body.append('file', file)
              if (importScope === 'department' && departmentId) body.append('department_id', String(departmentId))
              const response = await fetchWithRetry(`${API_BASE_URL}/timesheet/import`, { method: 'POST', headers: getAuthHeaders(), body })
              const data: ImportResult = await response.json()
              if (!response.ok) throw new Error(data.error || 'Ошибка импорта')
              const sheets: Timesheet[] = data.sheets ?? [data]
              const target = sheets.find(version => version.department_id === departmentId) ?? sheets[0]
              onChanged(target.id, target.year, target.month, target.department_id)
              toast.success(`Загружено табелей без проверки: ${sheets.length}`, {
                description: data.assigned_staff_numbers ? `Присвоено табельных номеров: ${data.assigned_staff_numbers}` : undefined,
              })
            })
          }} />
        </label>
      </>}
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {auditOpen && sheet && !manage && <TimesheetAuditLog key={sheet.id} sheetId={sheet.id} />}
  </div>
}
