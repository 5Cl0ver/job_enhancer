import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests that need no live stack (spec 054): the app runs on Vite
 * with made-up Supabase and API addresses, and each test answers the API
 * itself (tests/e2e/mocked/). Run: npx playwright test -c playwright.mock.config.ts
 */
// MOCK_PORT: run beside another checkout's server without reusing it.
const PORT = Number(process.env.MOCK_PORT) || 5199;

export default defineConfig({
  testDir: "./tests/e2e/mocked",
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort --open false`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 60_000,
    env: {
      VITE_SUPABASE_URL: "http://sb.test",
      VITE_SUPABASE_ANON_KEY: "sb_publishable_test",
      VITE_API_URL: "http://api.test",
    },
  },
});
