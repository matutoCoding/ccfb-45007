import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5391',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--no-sandbox'],
    },
  },
  projects: [
    {
      name: 'chromium-webgpu',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1680, height: 1000 } },
    },
  ],
  webServer: {
    command: 'npx vite --port 5391 --strictPort',
    url: 'http://localhost:5391',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
