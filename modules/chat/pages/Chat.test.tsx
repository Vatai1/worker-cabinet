import { afterEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Chat } from './Chat'

afterEach(cleanup)

const CHAT = 'https://chat.sakhalin.gov.ru/'

describe('Модуль «Чат»', () => {
  it('показывает спиннер и iframe чата, убирает спиннер после загрузки', () => {
    render(<Chat />)
    expect(screen.getByTitle('Чат')).toHaveAttribute('src', CHAT)
    expect(screen.getByText('Загружаем чат…')).toBeInTheDocument()
    fireEvent.load(screen.getByTitle('Чат'))
    expect(screen.queryByText('Загружаем чат…')).not.toBeInTheDocument()
  })

  it('после двух chat-need-login показывает оверлей и открывает попап логина', async () => {
    const open = vi.fn(() => ({ closed: true, close: vi.fn() }) as unknown as Window)
    vi.stubGlobal('open', open)
    render(<Chat />)
    fireEvent.load(screen.getByTitle('Чат'))
    window.postMessage('chat-need-login', '*')
    window.postMessage('chat-need-login', '*')
    await waitFor(() => expect(screen.getByText('Чат требует входа')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Войти в чат/ }))
    expect(open).toHaveBeenCalledWith(CHAT, 'chat-login', 'width=680,height=760')
  })

  it('по chat-login-done закрывает попап и перезагружает фрейм', async () => {
    const close = vi.fn()
    const popup = { closed: false, close } as unknown as Window
    vi.stubGlobal('open', vi.fn(() => popup))
    render(<Chat />)
    screen.getByTitle('Чат')
    window.postMessage('chat-need-login', '*')
    window.postMessage('chat-need-login', '*')
    await waitFor(() => expect(screen.getByText('Чат требует входа')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Войти в чат/ }))
    window.postMessage('chat-login-done', '*')
    await waitFor(() => expect(close).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('Чат требует входа')).not.toBeInTheDocument())
    expect(screen.getByTitle('Чат')).toBeInTheDocument()
  })
})
