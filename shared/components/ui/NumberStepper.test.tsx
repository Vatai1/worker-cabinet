import '@testing-library/jest-dom/vitest'
import { useState } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NumberStepper } from './NumberStepper'

afterEach(cleanup)

describe('NumberStepper', () => {
  it('увеличивает и уменьшает значение кнопками', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<NumberStepper aria-label="Часы" value={7} min={0} max={24} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Увеличить' }))
    expect(onChange).toHaveBeenLastCalledWith(8)
    await user.click(screen.getByRole('button', { name: 'Уменьшить' }))
    expect(onChange).toHaveBeenLastCalledWith(6)
  })

  it('не выходит за минимум и максимум кнопками', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { rerender } = render(<NumberStepper aria-label="Минуты" value={59} min={0} max={59} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Увеличить' }))
    expect(onChange).toHaveBeenLastCalledWith(59)
    rerender(<NumberStepper aria-label="Минуты" value={0} min={0} max={59} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Уменьшить' }))
    expect(onChange).toHaveBeenLastCalledWith(0)
  })

  it('передаёт введённое число и минимум при очистке', async () => {
    const user = userEvent.setup()
    function Fixture() {
      const [value, setValue] = useState<number | null>(null)
      return <NumberStepper aria-label="Часы" value={value} onChange={setValue} min={0} max={24} placeholder="ч" />
    }
    render(<Fixture />)
    const input = screen.getByRole('spinbutton', { name: 'Часы' })
    expect(input).toHaveValue(null)
    await user.type(input, '8')
    expect(input).toHaveValue(8)
    await user.clear(input)
    expect(input).toHaveValue(0)
  })

  it('стартует с шага от минимума при увеличении из пустого состояния', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<NumberStepper aria-label="Часы" value={null} min={0} max={24} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Увеличить' }))
    expect(onChange).toHaveBeenLastCalledWith(1)
  })

  it('блокирует кнопки и ввод в отключённом состоянии', () => {
    render(<NumberStepper aria-label="Часы" value={5} min={0} max={24} onChange={vi.fn()} disabled />)
    expect(screen.getByRole('spinbutton', { name: 'Часы' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Увеличить' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Уменьшить' })).toBeDisabled()
  })

  it('использует подписи кнопок из пропсов', () => {
    render(<NumberStepper aria-label="Минуты" value={5} min={0} max={59} onChange={vi.fn()} decreaseLabel="Меньше минут" increaseLabel="Больше минут" />)
    expect(screen.getByRole('button', { name: 'Меньше минут' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Больше минут' })).toBeInTheDocument()
  })
})
