import { useEffect, useState } from 'react'
import { Badge } from '@/shared/components/ui/Badge'
import { Button } from '@/shared/components/ui/Button'
import { Input } from '@/shared/components/ui/Input'
import { Label } from '@/shared/components/ui/Label'
import { Select } from '@/shared/components/ui/Select'
import { ChevronLeft, ChevronRight, Loader2, Search } from 'lucide-react'
import { formatDateTime, getErrorMessage } from '@/shared/lib/utils'
import { apiGet } from '@/shared/lib/apiClient'

interface EmailLogItem {
  id: number
  recipient: string | null
  recipient_name: string
  subject: string
  status: string
  attempts: number
  error: string | null
  created_at: string
  sent_at: string | null
  next_attempt_at: string | null
  email_last_attempt_at: string | null
  email_message_id: string | null
}

interface EmailLogPage {
  emails: EmailLogItem[]
  total: number
  page: number
  limit: number
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'В очереди', processing: 'Отправляется', sent: 'Отправлено', failed: 'Ошибка', cancelled: 'Отменено',
}

const PAGE_SIZE = 20

export function NotificationEmailLog({ refreshVersion }: { refreshVersion: number }) {
  const [data, setData] = useState<EmailLogPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('all')
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [retryVersion, setRetryVersion] = useState(0)

  useEffect(() => {
    let active = true
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) })
    if (status !== 'all') params.set('status', status)
    if (appliedSearch) params.set('search', appliedSearch)
    setLoading(true)
    setError(null)
    apiGet<EmailLogPage>(`/admin/notifications/emails?${params}`)
      .then(result => {
        if (!active) return
        const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE))
        if (page > lastPage) { setPage(lastPage); return }
        setData(result)
      })
      .catch(err => { if (active) setError(getErrorMessage(err)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [page, status, appliedSearch, refreshVersion, retryVersion])

  const pages = Math.max(1, Math.ceil((data?.total || 0) / PAGE_SIZE))

  return (
    <section className="mt-6 min-w-0 space-y-4 border-t border-border pt-5" aria-label="Журнал писем">
      <div>
        <h4 className="font-semibold">Журнал писем</h4>
        <p className="text-xs text-muted-foreground">Текущий статус каждого письма и результат последней попытки отправки. Отправлено — письмо принято почтовым сервером.</p>
      </div>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault()
        setPage(1)
        setAppliedSearch(search.trim())
        setRetryVersion(current => current + 1)
      }}>
        <div className="w-full space-y-1.5 sm:w-48">
          <Label htmlFor="email-log-status">Статус письма</Label>
          <Select id="email-log-status" value={status} onChange={value => { setStatus(value); setPage(1) }}>
            <option value="all">Все статусы</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <Label htmlFor="email-log-search">Получатель или тема</Label>
          <Input id="email-log-search" value={search} maxLength={200} onChange={event => setSearch(event.target.value)} placeholder="Имя, адрес почты или тема письма" />
        </div>
        <Button type="submit" variant="outline" disabled={loading}><Search className="h-4 w-4" />Найти</Button>
      </form>
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => setRetryVersion(current => current + 1)}>Повторить загрузку журнала</Button>
        </div>
      )}
      {loading && !data ? (
        <div role="status" aria-label="Загрузка журнала писем" className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : data && (
        <>
          <div className="overflow-x-auto rounded-xl border border-border" aria-busy={loading}>
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-3">Создано / отправлено</th>
                  <th scope="col" className="px-3 py-3">Получатель</th>
                  <th scope="col" className="px-3 py-3">Тема и подробности</th>
                  <th scope="col" className="px-3 py-3">Статус</th>
                  <th scope="col" className="px-3 py-3 text-center">Попыток</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.emails.map(email => (
                  <tr key={email.id} className="align-top">
                    <td className="whitespace-nowrap px-3 py-3 text-xs">
                      <p>{formatDateTime(email.created_at)}</p>
                      {email.sent_at && <p className="mt-1 text-muted-foreground">Отправлено: {formatDateTime(email.sent_at)}</p>}
                    </td>
                    <td className="max-w-[230px] break-words px-3 py-3">
                      <p className="font-medium">{email.recipient_name || 'Сотрудник'}</p>
                      <p className="text-xs text-muted-foreground">{email.recipient || 'Нет адреса почты'}</p>
                    </td>
                    <td className="min-w-[220px] max-w-md break-words px-3 py-3">
                      <p className="font-medium">{email.subject || 'Без темы'}</p>
                      {email.error && <p className="mt-1 whitespace-pre-wrap text-xs text-destructive">{email.error}</p>}
                      {(email.email_last_attempt_at || email.next_attempt_at || email.email_message_id) && (
                        <details className="mt-1 text-xs text-muted-foreground">
                          <summary className="cursor-pointer hover:text-foreground">Подробности отправки</summary>
                          <div className="mt-2 space-y-1">
                            {email.email_last_attempt_at && <p>Последняя попытка: {formatDateTime(email.email_last_attempt_at)}</p>}
                            {email.next_attempt_at && <p>Следующая попытка: {formatDateTime(email.next_attempt_at)}</p>}
                            {email.email_message_id && <p className="break-all">Идентификатор письма: {email.email_message_id}</p>}
                          </div>
                        </details>
                      )}
                    </td>
                    <td className="px-3 py-3"><Badge variant={email.status === 'sent' ? 'success' : email.status === 'failed' ? 'destructive' : email.status === 'cancelled' ? 'secondary' : 'warning'}>{STATUS_LABELS[email.status] || email.status}</Badge></td>
                    <td className="px-3 py-3 text-center">{email.attempts}</td>
                  </tr>
                ))}
                {!data.emails.length && <tr><td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">Письма не найдены</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Всего: {data.total} · Страница {page} из {pages}{loading ? ' · Обновление…' : ''}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" aria-label="Предыдущая страница писем" disabled={loading || page === 1} onClick={() => setPage(current => current - 1)}><ChevronLeft className="h-4 w-4" /></Button>
              <Button variant="outline" size="sm" aria-label="Следующая страница писем" disabled={loading || page >= pages} onClick={() => setPage(current => current + 1)}><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
