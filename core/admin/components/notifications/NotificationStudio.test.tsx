import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NotificationStudio } from './NotificationStudio'
import { apiGet, apiPost, apiPut } from '@/shared/lib/apiClient'

vi.mock('@/shared/lib/apiClient', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn() }))

const templates = [
  {
    type: 'vacation_created', name: 'Заявка на отпуск',
    variables: [
      { key: 'notificationTitle', label: 'Исходный заголовок' },
      { key: 'employeeName', label: 'ФИО сотрудника' },
      { key: 'startDate', label: 'Начало отпуска' },
      { key: 'endDate', label: 'Окончание отпуска' },
    ],
    defaults: { title: '{{notificationTitle}}', body: '{{employeeName}}: {{startDate}} — {{endDate}}' },
    template: null,
    sample: { notificationTitle: 'Заявка на отпуск', employeeName: 'Иванов Иван', startDate: '01.12.2026', endDate: '14.12.2026' },
  },
  {
    type: 'generic', name: 'Уведомление',
    variables: [
      { key: 'notificationTitle', label: 'Исходный заголовок' },
      { key: 'title', label: 'Название' },
      { key: 'message', label: 'Исходный текст' },
    ],
    defaults: { title: '{{notificationTitle}}', body: '{{message}}' },
    template: { title: 'Своё', body: 'Свой текст' },
    sample: { notificationTitle: 'Уведомление', message: 'Текст сообщения' },
  },
]

const previewResponse = {
  subject: 'Тема',
  html: '<html><body><div data-editable="title">Тема</div><div data-editable="body">Текст</div></body></html>',
  text: 'Текст письма',
  sample: {},
}

const saveButton = () => screen.getByRole('button', { name: /Сохранить содержание/ }) as HTMLButtonElement

beforeEach(() => {
  vi.mocked(apiGet).mockResolvedValue(templates)
  vi.mocked(apiPost).mockResolvedValue(previewResponse)
  vi.mocked(apiPut).mockResolvedValue(templates)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

it('студия рендерит список типов, живое превью, палитру и демо-данные', async () => {
  render(<NotificationStudio />)
  const iframe = await screen.findByTitle('Живой предпросмотр письма')
  expect(iframe.getAttribute('sandbox')).toBe('allow-scripts')
  await waitFor(() => expect(iframe.getAttribute('srcdoc')).toContain('data-editable'))
  expect(iframe.getAttribute('srcdoc')).toContain('wc-preview')
  expect(screen.getByRole('button', { name: 'Заявка на отпуск' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Уведомление' })).toBeTruthy()
  expect(screen.getByText('Отпуск')).toBeTruthy()
  expect(screen.getByText('Прочее')).toBeTruthy()
  expect(await screen.findByText((_, element) => element?.textContent === 'Тема письма: Заявка на отпуск')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Письмо' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Текст' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Push' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Десктоп' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Мобильный' })).toBeTruthy()
  expect(screen.getByText('Исходный заголовок')).toBeTruthy()
  expect(await screen.findByLabelText('ФИО сотрудника')).toBeTruthy()
  expect(apiPost).toHaveBeenCalledWith('/admin/notification-templates/preview', { type: 'vacation_created', title: '{{notificationTitle}}', body: '{{employeeName}}: {{startDate}} — {{endDate}}' })
})

it('переключение типа обновляет превью, вкладки меняют вид, сброс доступен только для сохранённого шаблона', async () => {
  render(<NotificationStudio />)
  await screen.findByTitle('Живой предпросмотр письма')
  await waitFor(() => expect(apiPost).toHaveBeenCalled())
  vi.mocked(apiPost).mockClear()

  fireEvent.click(screen.getByRole('button', { name: 'Уведомление' }))
  await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/admin/notification-templates/preview', { type: 'generic', title: 'Своё', body: 'Свой текст' }))
  expect((screen.getByRole('button', { name: 'Сбросить к стандартному' }) as HTMLButtonElement).disabled).toBe(false)

  fireEvent.click(screen.getByRole('button', { name: 'Push' }))
  expect(screen.queryByTitle('Живой предпросмотр письма')).toBeNull()
  expect(screen.getByText('Своё')).toBeTruthy()
  expect(screen.getByText('Свой текст')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Текст' }))
  await screen.findByText('Текст письма', { selector: 'pre' })
})

it('правка в полях исходника обновляет черновик и предпросмотр, палитра вставляет переменную', async () => {
  render(<NotificationStudio />)
  await screen.findByTitle('Живой предпросмотр письма')
  fireEvent.click(screen.getByRole('button', { name: /Исходник шаблона/ }))
  const body = screen.getByLabelText('Текст уведомления') as HTMLTextAreaElement
  fireEvent.change(body, { target: { value: '{{employeeName}} уходит в отпуск' } })
  await waitFor(() => expect(saveButton().disabled).toBe(false))
  await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/admin/notification-templates/preview', expect.objectContaining({ body: '{{employeeName}} уходит в отпуск' })), { timeout: 2000 })

  fireEvent.click(screen.getByRole('button', { name: '{{endDate}}' }))
  await waitFor(() => expect((screen.getByLabelText('Текст уведомления') as HTMLTextAreaElement).value).toBe('{{employeeName}} уходит в отпуск{{endDate}}'))
})

it('правка из письма через postMessage обновляет черновик и уходит в предпросмотр после паузы', async () => {
  render(<NotificationStudio />)
  const iframe = await screen.findByTitle('Живой предпросмотр письма') as HTMLIFrameElement
  await waitFor(() => expect(apiPost).toHaveBeenCalled())
  const calls = vi.mocked(apiPost).mock.calls.length

  window.dispatchEvent(new MessageEvent('message', {
    data: { source: 'wc-preview', type: 'edit', field: 'body', text: 'Правка прямо в письме' },
    source: iframe.contentWindow,
  }))
  fireEvent.click(screen.getByRole('button', { name: /Исходник шаблона/ }))
  await waitFor(() => expect((screen.getByLabelText('Текст уведомления') as HTMLTextAreaElement).value).toBe('Правка прямо в письме'))
  await waitFor(() => expect(vi.mocked(apiPost).mock.calls.length).toBeGreaterThan(calls), { timeout: 2000 })
})

it('сохранение отправляет шаблон и сбрасывает черновик', async () => {
  render(<NotificationStudio />)
  await screen.findByTitle('Живой предпросмотр письма')
  fireEvent.click(screen.getByRole('button', { name: /Исходник шаблона/ }))
  const title = screen.getByLabelText('Заголовок / тема письма') as HTMLInputElement
  fireEvent.change(title, { target: { value: 'Отпуск сотрудника' } })
  await waitFor(() => expect(saveButton().disabled).toBe(false))
  fireEvent.click(saveButton())
  await waitFor(() => expect(apiPut).toHaveBeenCalledWith('/admin/notification-templates/vacation_created', { template: { title: 'Отпуск сотрудника', body: '{{employeeName}}: {{startDate}} — {{endDate}}' } }))
  await waitFor(() => expect(saveButton().disabled).toBe(true))
})

it('неизвестные переменные и битый синтаксис подсвечиваются и блокируют сохранение', async () => {
  render(<NotificationStudio />)
  await screen.findByTitle('Живой предпросмотр письма')
  fireEvent.click(screen.getByRole('button', { name: /Исходник шаблона/ }))
  const body = screen.getByLabelText('Текст уведомления') as HTMLTextAreaElement
  fireEvent.change(body, { target: { value: '{{unknown}} текст' } })
  expect(await screen.findAllByText(/Неизвестные переменные/)).toHaveLength(2)
  expect(saveButton().disabled).toBe(true)
  expect(screen.getAllByText(/Неизвестные переменные: \{\{unknown\}\}/).length).toBeGreaterThan(0)
  expect(screen.getByRole('button', { name: '{{employeeName}}' })).toBeTruthy()
})

it('переключение типа при зависшем редактировании письма (потерянный blur) рендерит новое письмо', async () => {
  vi.mocked(apiPost).mockImplementation(async (_url: string, body?: unknown) => ({ subject: 'Тема', html: `<html><body>TYPE:${(body as Record<string, string>).type}</body></html>`, text: 'Текст', sample: {} }))
  render(<NotificationStudio />)
  const iframe = await screen.findByTitle('Живой предпросмотр письма') as HTMLIFrameElement
  await waitFor(() => expect(iframe.getAttribute('srcdoc')).toContain('TYPE:vacation_created'))
  const liveFrame = () => document.querySelector('iframe[title="Живой предпросмотр письма"]') as HTMLIFrameElement | null

  window.dispatchEvent(new MessageEvent('message', { data: { source: 'wc-preview', type: 'focus', field: 'title' }, source: iframe.contentWindow }))
  window.dispatchEvent(new MessageEvent('message', { data: { source: 'wc-preview', type: 'edit', field: 'title', text: 'Черновик' }, source: iframe.contentWindow }))
  await new Promise(resolve => setTimeout(resolve, 600))

  fireEvent.click(screen.getByRole('button', { name: 'Уведомление' }))
  await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/admin/notification-templates/preview', expect.objectContaining({ type: 'generic' })))
  await waitFor(() => expect(liveFrame()?.getAttribute('srcdoc')).toContain('TYPE:generic'), { timeout: 2000 })
  vi.mocked(apiPost).mockResolvedValue(previewResponse)
})

it('сбой предпросмотра повторяется автоматически и письмо появляется', async () => {
  vi.mocked(apiPost).mockRejectedValueOnce(new Error('сбой сети'))
  render(<NotificationStudio />)
  expect(await screen.findByText(/Предпросмотр письма недоступен/)).toBeTruthy()
  await waitFor(() => expect(screen.getByTitle('Живой предпросмотр письма')).toBeTruthy(), { timeout: 4000 })
  await waitFor(() => expect(screen.queryByText('Предпросмотр письма недоступен')).toBeNull(), { timeout: 4000 })
})

it('демо-даты выбираются календарём и уходят в предпросмотр в формате образца', async () => {
  render(<NotificationStudio />)
  await screen.findByTitle('Живой предпросмотр письма')
  const startInput = screen.getByLabelText('Начало отпуска') as HTMLInputElement
  const endInput = screen.getByLabelText('Окончание отпуска') as HTMLInputElement
  expect(startInput.type).toBe('date')
  expect(endInput.type).toBe('date')
  expect(startInput.value).toBe('2026-12-01')
  expect(endInput.value).toBe('2026-12-14')
  expect((screen.getByLabelText('ФИО сотрудника') as HTMLInputElement).type).toBe('text')

  fireEvent.change(startInput, { target: { value: '2027-01-05' } })
  await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/admin/notification-templates/preview', expect.objectContaining({ sample: expect.objectContaining({ startDate: '05.01.2027' }) })), { timeout: 2000 })
})

it('демо-данные уходят в предпросмотр и сбрасываются к образцу', async () => {
  render(<NotificationStudio />)
  await screen.findByTitle('Живой предпросмотр письма')
  const sampleInput = screen.getByLabelText('ФИО сотрудника') as HTMLInputElement
  fireEvent.change(sampleInput, { target: { value: 'Петров Пётр' } })
  await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/admin/notification-templates/preview', expect.objectContaining({ sample: expect.objectContaining({ employeeName: 'Петров Пётр' }) })), { timeout: 2000 })
  expect(screen.getByText((_, element) => element?.textContent === 'Тема письма: Заявка на отпуск')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /как в образце/ }))
  await waitFor(() => expect((screen.getByLabelText('ФИО сотрудника') as HTMLInputElement).value).toBe('Иванов Иван'))
})
