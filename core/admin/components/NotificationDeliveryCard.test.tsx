import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NotificationDeliveryCard } from './NotificationDeliveryCard'
import { NotificationEmailLog } from './NotificationEmailLog'
import { apiGet, apiPatch } from '@/shared/lib/apiClient'

vi.mock('@/shared/lib/apiClient', () => ({ apiGet: vi.fn(), apiPatch: vi.fn(), apiPost: vi.fn() }))

const email = {
  id: 1, subject: 'Ваша заявка согласована', recipient: 'employee@example.test', recipient_name: 'Иванов Иван',
  status: 'failed', attempts: 5, error: '550 Адрес отклонён', created_at: '2026-12-01T01:00:00Z', sent_at: null,
  next_attempt_at: null, email_last_attempt_at: '2026-12-01T02:00:00Z', email_message_id: null,
}
const log = (page = 1) => ({ emails: [{ ...email, id: page }], total: 21, page, limit: 20 })
const stats = (paused = false) => ({ email_pending: 3, email_failed: 1, email_sent_24h: 2, push_pending: 0, oldest_pending_seconds: 7200, mail_configured: true, mail_rate_per_minute: 20, email_paused: paused })
let paused = false

beforeEach(() => {
  paused = false
  vi.mocked(apiGet).mockImplementation(async path => path.includes('/stats') ? stats(paused) : log(Number(new URLSearchParams(path.split('?')[1]).get('page') || 1)))
  vi.mocked(apiPatch).mockImplementation(async (_path, body) => { paused = (body as { paused: boolean }).paused; return { email_paused: paused } })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

it('останавливает и начинает рассылку через API, показывает состояние и журнал с ошибками', async () => {
  const user = userEvent.setup()
  render(<NotificationDeliveryCard />)
  await screen.findByText('Ваша заявка согласована')
  expect(screen.getByText('employee@example.test')).toBeTruthy()
  expect(screen.getByText('550 Адрес отклонён')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Остановить рассылку' }))
  await waitFor(() => expect(apiPatch).toHaveBeenCalledWith('/admin/notifications/email-delivery', { paused: true }))
  await screen.findByText('Рассылка остановлена')
  expect(screen.queryByText(/Письма не уходят дольше 15 минут/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Начать рассылку' }))
  await waitFor(() => expect(apiPatch).toHaveBeenLastCalledWith('/admin/notifications/email-delivery', { paused: false }))
  await screen.findByRole('button', { name: 'Остановить рассылку' })
})

it('при ошибке сохранения сохраняет прежнее состояние рассылки', async () => {
  const user = userEvent.setup()
  vi.mocked(apiPatch).mockRejectedValue(new Error('Сервер недоступен'))
  render(<NotificationDeliveryCard />)
  const stop = await screen.findByRole('button', { name: 'Остановить рассылку' })
  await user.click(stop)
  await waitFor(() => expect(apiPatch).toHaveBeenCalledTimes(1))
  await waitFor(() => expect((stop as HTMLButtonElement).disabled).toBe(false))
  expect(screen.getByText('Рассылка включена')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Начать рассылку' })).toBeNull()
})

it('переключает страницы и фильтры журнала, поиск возвращает на первую страницу', async () => {
  const user = userEvent.setup()
  render(<NotificationEmailLog refreshVersion={0} />)
  await screen.findByText('Ваша заявка согласована')
  await user.click(screen.getByRole('button', { name: 'Следующая страница писем' }))
  await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/admin/notifications/emails?page=2&limit=20'))
  await user.type(screen.getByLabelText('Получатель или тема'), 'Иванов')
  await user.click(screen.getByRole('button', { name: 'Найти' }))
  await waitFor(() => expect(apiGet).toHaveBeenCalledWith(`/admin/notifications/emails?page=1&limit=20&search=${encodeURIComponent('Иванов')}`))
  await user.click(screen.getByRole('combobox', { name: 'Статус письма' }))
  await user.click(screen.getByRole('option', { name: 'Ошибка' }))
  await waitFor(() => expect(apiGet).toHaveBeenCalledWith(`/admin/notifications/emails?page=1&limit=20&status=failed&search=${encodeURIComponent('Иванов')}`))
})

it('показывает ошибку журнала и повторяет загрузку без изменения рассылки', async () => {
  const user = userEvent.setup()
  vi.mocked(apiGet).mockRejectedValueOnce(new Error('Журнал недоступен'))
  render(<NotificationEmailLog refreshVersion={0} />)
  expect((await screen.findByRole('alert')).textContent).toContain('Журнал недоступен')
  await user.click(screen.getByRole('button', { name: 'Повторить загрузку журнала' }))
  await screen.findByText('Ваша заявка согласована')
  expect(apiPatch).not.toHaveBeenCalled()
})

it('сохраняет последние показанные письма при неудачном обновлении', async () => {
  const { rerender } = render(<NotificationEmailLog refreshVersion={0} />)
  await screen.findByText('Ваша заявка согласована')
  vi.mocked(apiGet).mockRejectedValueOnce(new Error('Обновление не удалось'))
  rerender(<NotificationEmailLog refreshVersion={1} />)
  await screen.findByRole('alert')
  expect(screen.getByText('Ваша заявка согласована')).toBeTruthy()
})
