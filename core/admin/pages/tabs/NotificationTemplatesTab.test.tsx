import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { NotificationTemplatesTab } from './NotificationTemplatesTab'
import { apiGet, apiPost } from '@/shared/lib/apiClient'

vi.mock('@/shared/lib/apiClient', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn() }))

const fixture = [{
  type: 'vacation_created', name: 'Заявка на отпуск',
  variables: [
    { key: 'notificationTitle', label: 'Исходный заголовок' },
    { key: 'employeeName', label: 'ФИО сотрудника' },
  ],
  defaults: { title: '{{notificationTitle}}', body: '{{employeeName}}: дата' }, template: null,
  sample: { notificationTitle: 'Заявка на отпуск', employeeName: 'Иванов Иван' },
}]

beforeEach(() => {
  vi.mocked(apiGet).mockResolvedValue(fixture)
  vi.mocked(apiPost).mockResolvedValue({ subject: 'Тема', html: '<html></html>', text: 'Тема', sample: {} })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

it('страница «Уведомления» со студией конструктора и живым предпросмотром', async () => {
  render(<NotificationTemplatesTab />)
  expect(screen.getByRole('heading', { name: 'Уведомления' })).toBeTruthy()
  expect(screen.getByText('Настройки системы')).toBeTruthy()
  expect(await screen.findByTitle('Живой предпросмотр письма')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Заявка на отпуск' })).toBeTruthy()
})
