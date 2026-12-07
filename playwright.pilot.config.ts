import { defineConfig } from "@playwright/test";

/**
 * The real repair journey, start to finish, against a LOCAL production build
 * on an empty database with the Solana devnet test keys. No server is started
 * here, because the run needs a new database and keys in its environment:
 *
 *   pnpm build
 *   (start `next start` on an empty PGLITE_DATA_DIR with CRON_SECRET set)
 *   PILOT_CRON_SECRET=<the same value> pnpm e2e:pilot
 *
 * It only ever runs against localhost. See docs/TESTING_PILOT.md.
 */
const baseURL = process.env.PILOT_BASE_URL ?? "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(baseURL)) {
  throw new Error("The pilot journey only runs against a local server.");
}

export default defineConfig({
  testDir: "e2e/pilot",
  reporter: "list",
  workers: 1,
  retries: 0,
  // Each Solana step takes several seconds and each release waits a minute.
  timeout: 12 * 60_000,
  // A busy PC can take more than the usual five seconds to show a page.
  expect: { timeout: 20_000 },
  // A missing button fails in half a minute instead of waiting out the whole test.
  use: { baseURL, channel: "chrome", actionTimeout: 30_000, navigationTimeout: 60_000 },
});
