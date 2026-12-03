import { defineConfig } from "@playwright/test";

// MV3 extensions require a persistent context launched headed (or under xvfb in
// CI). Each test file drives that itself, so there's no global `use` browser.
// CI splits the files across machines with --shard=N/4 (files, not tests, are
// the unit because fullyParallel is off).
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  // One retry in CI only: a test that passes on retry is reported as "flaky"
  // (not hidden), and its first failure keeps a trace to look at.
  retries: process.env.CI ? 1 : 0,
  reporter: "list", // plain text so the output is readable in a terminal / by CI
  // Traces land in test-results/ only for failed tests; CI uploads that folder.
  use: { trace: "retain-on-failure" },
});
