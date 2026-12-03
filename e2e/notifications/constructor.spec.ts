import { test, expect } from '@playwright/test'
import { loginAs } from '../helpers'

test.describe.configure({ mode: 'default', timeout: 120_000 })

test('UC-N1: конструктор уведомлений — правка прямо в письме, автодополнение, сохранение и сброс', async ({ page }) => {
  await loginAs(page, 'superadmin')
  await page.goto('/admin/global?tab=notification-templates')
  await expect(page.getByRole('heading', { name: 'Уведомления' })).toBeVisible()

  const frame = page.frameLocator('iframe[title="Живой предпросмотр письма"]')
  const heading = frame.locator('[data-editable="title"]')
  await expect(heading).toBeVisible({ timeout: 20_000 })
  await expect(heading).toContainText('{{notificationTitle}}')

  await page.getByRole('button', { name: 'Заявка на отпуск', exact: true }).click()
  await expect(heading).toContainText('{{notificationTitle}}')

  await heading.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('Отпуск: ')
  await page.keyboard.type('{{')
  const suggestion = frame.locator('.wc-ac button', { hasText: 'employeeName' }).first()
  await expect(suggestion).toBeVisible()
  await suggestion.click()
  await expect(heading).toContainText('Отпуск')
  await expect(heading).toContainText('{{employeeName}}')

  await page.getByRole('button', { name: /Исходник шаблона/ }).click()
  const titleInput = page.getByLabel('Заголовок / тема письма')
  await expect(titleInput).toHaveValue('Отпуск: {{employeeName}}')

  try {
    await page.getByRole('button', { name: /Сохранить содержание/ }).click()
    await expect(page.getByText('Содержание уведомления сохранено')).toBeVisible()
    await expect(page.getByRole('button', { name: /Сохранить содержание/ })).toBeDisabled()

    await page.reload()
    await expect(page.getByRole('heading', { name: 'Уведомления' })).toBeVisible()
    const frameAfter = page.frameLocator('iframe[title="Живой предпросмотр письма"]')
    await expect(frameAfter.locator('[data-editable="title"]')).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Заявка на отпуск', exact: true }).click()
    await page.getByRole('button', { name: /Исходник шаблона/ }).click()
    await expect(page.getByLabel('Заголовок / тема письма')).toHaveValue('Отпуск: {{employeeName}}')
    await expect(page.getByRole('button', { name: /Сбросить к стандартному/ })).toBeEnabled()

    await page.getByRole('button', { name: /Сбросить к стандартному/ }).click()
    await expect(page.getByText('Стандартное содержание восстановлено')).toBeVisible()
    await expect(page.getByLabel('Заголовок / тема письма')).toHaveValue('{{notificationTitle}}')
  } finally {
    const csrfCookie = (await page.context().cookies()).find(cookie => cookie.name === 'csrf_token')?.value
    await page.request.put('http://localhost:5000/api/admin/notification-templates/vacation_created', {
      headers: csrfCookie ? { 'x-csrf-token': csrfCookie } : {},
      data: { template: null },
    })
  }
})
