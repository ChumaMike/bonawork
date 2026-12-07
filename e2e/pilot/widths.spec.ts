/**
 * The signed-in pages at the seven widths the pilot must work at. At each:
 * nothing scrolls sideways, exactly one of the rail and the bar shows, and no
 * link or button in the page or the bar is shorter than 40 px.
 *
 * No Solana step. It uses the operator, whose pages are the widest.
 */
import { expect, test } from "@playwright/test";

import { SECRET, makeTeam } from "./people";

const WIDTHS = [320, 360, 390, 768, 1024, 1280, 1440];
const PAGES = [
  "/operator",
  "/operator/people",
  "/operator/places",
  "/operator/activity",
  "/operator/reports",
  "/operator/health",
  "/account",
  "/notifications",
];

test("signed-in pages fit every width from 320 to 1440 px", async ({
  baseURL,
  browser,
}) => {
  test.skip(!SECRET, "Set PILOT_CRON_SECRET to the local server's CRON_SECRET.");
  const team = await makeTeam(baseURL!);
  const storageState = await team.operator.storageState();
  const problems: string[] = [];

  for (const width of WIDTHS) {
    const context = await browser.newContext({
      viewport: { width, height: 800 },
      storageState,
    });
    const page = await context.newPage();
    for (const path of PAGES) {
      await page.goto(path, { waitUntil: "networkidle" });
      await expect(page.locator("h1").first()).toBeVisible();
      const seen = await page.evaluate(() => {
        const shown = (id: string) => {
          const el = document.querySelector(`[data-testid="${id}"]`);
          return Boolean(
            el &&
            el.getClientRects().length > 0 &&
            getComputedStyle(el).display !== "none",
          );
        };
        const short = [
          ...document.querySelectorAll("main a, main button, [data-testid=work-bar] a"),
        ]
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => ({
            height: el.getBoundingClientRect().height,
            text: (el.textContent ?? "").trim().slice(0, 30),
          }))
          .filter((el) => el.height > 0 && el.height < 40)
          .map((el) => `${el.text} (${Math.round(el.height)}px)`);
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          rail: shown("work-rail"),
          bar: shown("work-bar"),
          short: [...new Set(short)],
        };
      });
      if (seen.overflow > 0)
        problems.push(`${width}px ${path}: ${seen.overflow}px sideways`);
      if (seen.rail === seen.bar) {
        problems.push(
          `${width}px ${path}: rail and bar both ${seen.rail ? "shown" : "missing"}`,
        );
      }
      if (seen.short.length > 0) {
        problems.push(`${width}px ${path}: short targets ${seen.short.join(", ")}`);
      }
      // The rail takes over from the bar at 1024 px.
      expect(seen.rail, `${width}px ${path}: rail`).toBe(width >= 1024);
    }
    await context.close();
  }
  expect(problems).toEqual([]);
  await team.dispose();
});
