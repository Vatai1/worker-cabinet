import { expect, it } from 'vitest'
import { getNotificationBody, getNotificationTitle } from './notificationCopy'

it('содержание сохранённого шаблона используется вместо исходного сообщения', () => {
  const data = { subject: 'Исходная тема', message: 'Исходный текст', notificationCopy: { title: 'Своя тема', body: 'Свой текст\nв две строки' } }
  expect(getNotificationTitle(data, 'Уведомление')).toBe('Своя тема')
  expect(getNotificationBody('vacation_created', data)).toBe('Свой текст\nв две строки')
})

it('уведомления без шаблона сохраняют прежнее отображение', () => {
  expect(getNotificationTitle({ subject: 'Тема' }, 'Уведомление')).toBe('Тема')
  expect(getNotificationBody('bug_report_reply', { message: 'Ответ' })).toBe('Ответ')
  expect(getNotificationBody('vacation_created', { employeeName: 'Иван', startDate: '01.12', endDate: '14.12' })).toBe('Иван: 01.12 — 14.12')
})
