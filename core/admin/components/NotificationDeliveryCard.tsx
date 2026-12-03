import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/components/ui/Card'
import { Button } from '@/shared/components/ui/Button'
import { Badge } from '@/shared/components/ui/Badge'
import { NotificationEmailLog } from '@/core/admin/components/NotificationEmailLog'
import { confirmDialog } from '@/shared/components/ConfirmDialog'
import { Mail, RefreshCw, RotateCcw, Trash2, Pause, Play, Loader2 } from 'lucide-react'
import { apiGet, apiPatch, apiPost } from '@/shared/lib/apiClient'
import { cn, getErrorMessage } from '@/shared/lib/utils'

interface DeliveryStats {
  email_pending: number
  email_failed: number
  email_sent_24h: number
  push_pending: number
  oldest_pending_seconds: number | null
  mail_configured: boolean
  mail_rate_per_minute: number
  email_paused: boolean
}

const STUCK_AFTER_SECONDS = 15 * 60

function formatAge(seconds: number | null) {
  if (!seconds) return '—'
  if (seconds < 60) return `${seconds} с`
  if (seconds < 3600) return `${Math.round(seconds / 60)} мин`
  return `${Math.round(seconds / 3600)} ч`
}

export function NotificationDeliveryCard() {
  const [stats, setStats] = useState<DeliveryStats | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [changingDelivery, setChangingDelivery] = useState(false)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)
  const loadRequest = useRef(0)

  const load = useCallback(async () => {
    const request = ++loadRequest.current
    try {
      const data = await apiGet<DeliveryStats>('/admin/notifications/stats')
      if (request !== loadRequest.current) return
      setStats(data)
      setLoadError(null)
      setRefreshVersion(current => current + 1)
    } catch (err: unknown) {
      if (request === loadRequest.current) setLoadError(getErrorMessage(err))
    }
  }, [])

  const invalidateRequests = useCallback(() => { loadRequest.current++ }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 15_000)
    return () => { window.clearInterval(timer); invalidateRequests() }
  }, [load, invalidateRequests])

  const toggleDelivery = async () => {
    if (!stats) return
    setChangingDelivery(true)
    try {
      const state = await apiPatch<{ email_paused: boolean }>('/admin/notifications/email-delivery', { paused: !stats.email_paused })
      setStats(current => current ? { ...current, ...state } : current)
      toast.success(state.email_paused ? 'Рассылка писем остановлена' : 'Рассылка писем начата')
      await load()
    } catch (err: unknown) {
      toast.error(getErrorMessage(err))
    } finally {
      setChangingDelivery(false)
    }
  }

  const retry = async () => {
    setRetrying(true)
    try {
      const { retried } = await apiPost<{ retried: number }>('/admin/notifications/retry-failed')
      toast.success(`Поставлено на повторную отправку: ${retried}`)
      load()
    } catch (err: unknown) {
      toast.error(getErrorMessage(err))
    } finally {
      setRetrying(false)
    }
  }

  const clear = async () => {
    setClearing(true)
    try {
      const confirmed = await confirmDialog({
        title: 'Очистить очередь писем?',
        message: 'Отменить накопленные и недоставленные письма во всех организациях? Уведомления в кабинете и push сохранятся. Письма, которые уже отправляются, могут дойти до получателей.',
        confirmText: 'Очистить очередь',
        variant: 'danger',
      })
      if (!confirmed) return
      const { cancelled } = await apiPost<{ cancelled: number }>('/admin/notifications/clear-email-queue')
      toast.success(`Отменено отправок писем: ${cancelled}`)
      await load()
    } catch (err: unknown) {
      toast.error(getErrorMessage(err))
    } finally {
      setClearing(false)
    }
  }

  if (!stats) {
    return (
      <Card>
        <CardHeader><CardTitle>Доставка уведомлений</CardTitle></CardHeader>
        <CardContent>
          {loadError ? (
            <div role="alert" className="space-y-3">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" onClick={load}>Повторить загрузку</Button>
            </div>
          ) : (
            <div role="status" aria-label="Загрузка доставки уведомлений" className="flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          )}
        </CardContent>
      </Card>
    )
  }
  const stuck = !stats.email_paused && (stats.oldest_pending_seconds ?? 0) > STUCK_AFTER_SECONDS
  const busy = retrying || clearing || changingDelivery

  const tiles: [string, string | number, boolean][] = [
    ['В очереди писем', stats.email_pending, stuck],
    ['Ждёт дольше всех', formatAge(stats.oldest_pending_seconds), stuck],
    ['Не доставлено', stats.email_failed, stats.email_failed > 0],
    ['Отправлено за сутки', stats.email_sent_24h, false],
    ['Push в очереди', stats.push_pending, false],
  ]

  return (
    <Card data-testid="notification-delivery">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex flex-wrap items-center gap-2"><Mail className="h-5 w-5" /> Доставка уведомлений <Badge variant={stats.email_paused ? 'warning' : 'success'}>{stats.email_paused ? 'Рассылка остановлена' : 'Рассылка включена'}</Badge></CardTitle>
            <CardDescription>
              {stats.mail_configured
                ? `Почта настроена, не более ${stats.mail_rate_per_minute} писем в минуту`
                : 'Почта не настроена — уведомления приходят только на сайт и push'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={stats.email_paused ? 'default' : 'outline'} onClick={toggleDelivery} disabled={busy}>
              {changingDelivery ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : stats.email_paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {stats.email_paused ? 'Начать рассылку' : 'Остановить рассылку'}
            </Button>
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="mr-1 h-3.5 w-3.5" /> Обновить</Button>
            <Button size="sm" onClick={retry} disabled={busy || stats.email_failed === 0}>
              <RotateCcw className="mr-1 h-3.5 w-3.5" /> Повторить недоставленные
            </Button>
            <Button variant="destructive" size="sm" onClick={clear} disabled={busy || stats.email_pending + stats.email_failed === 0}>
              <Trash2 className="mr-1 h-3.5 w-3.5" /> Очистить очередь писем
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {loadError && <p role="alert" className="mb-3 text-sm text-destructive">{loadError}</p>}
        <p className="mb-3 text-xs text-muted-foreground">{stats.email_paused ? 'Письма сохраняются в очереди до начала рассылки. Уведомления в кабинете и push продолжают работать.' : 'Остановка сохраняет очередь писем. Письмо, уже переданное почтовому серверу, может завершить отправку.'}</p>
        {stuck && (
          <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Письма не уходят дольше 15 минут — проверьте, что запущен воркер уведомлений и доступен почтовый сервер.
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {tiles.map(([label, value, alert]) => (
            <div key={label} className={cn('rounded-xl border p-3 text-center', alert ? 'border-destructive/40 bg-destructive/5' : 'border-border/60')}>
              <div className={cn('text-2xl font-bold', alert && 'text-destructive')}>{value}</div>
              <div className="text-xs text-muted-foreground">{label}</div>
            </div>
          ))}
        </div>
        <NotificationEmailLog refreshVersion={refreshVersion} />
      </CardContent>
    </Card>
  )
}
