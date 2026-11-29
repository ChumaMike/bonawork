/**
 * The whole public site against a LIVE deployment: every page loads, every
 * link on it goes somewhere, no API call fails, and each test account signs in
 * with one click and lands on its own page.
 *
 *   LIVE_BASE_URL=https://bonawork.vercel.app pnpm e2e:live site
 *
 * Nothing here funds or releases money; the 7-step flow on Solana devnet is
 * walked by hand (docs/DEMO_SCRIPT.md).
 */
import { expect, test, type Page } from "@playwright/test";

const PUBLIC_PAGES = [
  "/",
  "/issues",
  "/schools",
  "/track",
  "/verify",
  "/report",
  "/sign-in",
  "/demo",
  "/agent",
];

const ACCOUNTS = [
  { cta: "Sign in as Nomvula", name: "Nomvula Dlamini", bench: "/school" },
  { cta: "Sign in as Naledi", name: "Naledi Dlamini", bench: "/fund" },
  { cta: "Sign in as Themba", name: "Themba Zulu", bench: "/jobs" },
  { cta: "Sign in as Sipho", name: "Sipho Mokoena", bench: "/checks" },
];

/** Page errors and API responses of 500 and up, collected while a test runs. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("response", (response) => {
    if (response.url().includes("/api/") && response.status() >= 500) {
      problems.push(`${response.status()} ${new URL(response.url()).pathname}`);
    }
  });
  return problems;
}

async function loaded(page: Page) {
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator("main [role=status]:visible")).toHaveCount(0, {
    timeout: 30_000,
  });
}

async function sameSiteLinks(page: Page): Promise<string[]> {
  const hrefs = await page
    .locator("a[href^='/']")
    .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  return [...new Set(hrefs.map((h) => h.split("#")[0]).filter(Boolean))];
}

test.describe("public pages", () => {
  for (const path of PUBLIC_PAGES) {
    test(`${path} loads with no failed API call`, async ({ page }) => {
      const problems = watch(page);
      const response = await page.goto(path);
      expect(response?.status(), "page status").toBeLessThan(400);
      await loaded(page);
      expect(problems).toEqual([]);
    });
  }

  test("the issue list shows cases, and the first one opens", async ({ page }) => {
    const problems = watch(page);
    await page.goto("/issues");
    await loaded(page);
    const first = page.locator("a[href^='/issues/']").first();
    await expect(first).toBeVisible({ timeout: 30_000 });
    await first.click();
    await expect(page).toHaveURL(/\/issues\/[^/]+$/);
    await loaded(page);
    expect(problems).toEqual([]);
  });

  test("the schools list shows schools, and the first one opens", async ({ page }) => {
    const problems = watch(page);
    await page.goto("/schools");
    await loaded(page);
    const first = page.locator("a[href^='/schools/']").first();
    await expect(first).toBeVisible({ timeout: 30_000 });
    await first.click();
    await expect(page).toHaveURL(/\/schools\/[^/]+$/);
    await loaded(page);
    expect(problems).toEqual([]);
  });
});

test("every link on the home page and header leads to a page", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await loaded(page);
  const broken: string[] = [];
  for (const href of await sameSiteLinks(page)) {
    const response = await request.get(href);
    if (response.status() >= 400) broken.push(`${response.status()} ${href}`);
  }
  expect(broken).toEqual([]);
});

test.describe("one-click test accounts", () => {
  for (const account of ACCOUNTS) {
    test(`${account.cta} opens ${account.bench}`, async ({ page }) => {
      const problems = watch(page);
      await page.goto("/sign-in");
      await loaded(page);
      await page.getByRole("button", { name: new RegExp(account.cta) }).click();
      await expect(page).toHaveURL(new RegExp(`${account.bench}$`), { timeout: 45_000 });
      await loaded(page);
      await expect(page.getByTestId("role-switch")).toContainText(account.name);
      // Every link on the signed-in page leads somewhere.
      const broken: string[] = [];
      for (const href of await sameSiteLinks(page)) {
        const response = await page.request.get(href);
        if (response.status() >= 400) broken.push(`${response.status()} ${href}`);
      }
      expect(broken).toEqual([]);
      expect(problems).toEqual([]);
    });
  }

  test("Continue without signing in signs out", async ({ page }) => {
    const problems = watch(page);
    await page.goto("/sign-in");
    await loaded(page);
    await page.getByRole("button", { name: /Sign in as Nomvula/ }).click();
    await expect(page).toHaveURL(/\/school$/, { timeout: 45_000 });
    await page.goto("/sign-in");
    await loaded(page);
    await page.getByRole("button", { name: /Continue without signing in/ }).click();
    await expect(page).toHaveURL(/\/demo$/, { timeout: 45_000 });
    await expect(page.getByTestId("role-switch")).toHaveCount(0);
    expect(problems).toEqual([]);
  });
});
