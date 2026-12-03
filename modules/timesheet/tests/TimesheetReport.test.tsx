import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TimesheetReport } from '@/modules/timesheet/components/TimesheetReport'
import { apiGet } from '@/shared/lib/apiClient'

vi.mock('@/shared/lib/apiClient')

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('Отчёт по табелю', () => {
  it('считает выходные и дни отдыха отдельной категорией, а не неявкой', async () => {
    const user = userEvent.setup()
    vi.mocked(apiGet).mockResolvedValue([
      { id: 1, name: 'Иванов Иван', department: 'Отдел', code: 'В', marks: [{ staff_number: '1', code: 'В' }] },
      { id: 2, name: 'Петров Пётр', department: 'Отдел', code: 'Я', marks: [{ staff_number: '2', code: 'Я' }] },
      { id: 3, name: 'Сидоров Сидор', department: 'Отдел', code: 'НН', marks: [{ staff_number: '3', code: 'НН' }] },
      { id: 4, name: 'Безотметкин Безотметка', department: 'Отдел', code: null, marks: [{ staff_number: '4', code: null }] },
      { id: 5, name: 'Отдыхов Отдых', department: 'Отдел', code: 'НВ', marks: [{ staff_number: '5', code: 'НВ' }] },
    ])

    render(<TimesheetReport />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Показать список · Выходной' })).toBeVisible())

    const card = (label: string) => screen.getByRole('button', { name: `Показать список · ${label}` }).closest('div')!
    expect(within(card('Явка')).getByText('1 человек')).toBeVisible()
    expect(within(card('Неявка')).getByText('1 человек')).toBeVisible()
    expect(within(card('Выходной')).getByText('2 человека')).toBeVisible()
    expect(within(card('Нет данных')).getByText('1 человек')).toBeVisible()
    expect(within(card('Всего')).getByText('5 человек')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Показать список · Выходной' }))
    const list = screen.getByRole('list')
    expect(within(list).getByText('Иванов Иван')).toBeVisible()
    expect(within(list).getByText('Отдыхов Отдых')).toBeVisible()
    expect(within(list).queryByText('Петров Пётр')).not.toBeInTheDocument()
  })
})
