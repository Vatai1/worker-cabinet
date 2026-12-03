import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 120000,
  retries: 0,
  reporter: 'line',
  use: { baseURL: 'http://localhost:3000', actionTimeout: 10000, viewport: { width: 1920, height: 1080 } },
  projects: [
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
})
