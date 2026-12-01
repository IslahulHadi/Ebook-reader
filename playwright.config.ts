import { defineConfig } from '@playwright/test';

// Port 5318 is used only by the tests, so test data never mixes with the real data on 5317.
const PORT = 5318;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    channel: 'chrome',
    serviceWorkers: 'block',
    locale: 'id-ID',
  },
  webServer: {
    command: `npx vite preview --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: false,
  },
});
