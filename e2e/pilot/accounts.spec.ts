/**
 * Accounts and organisations, in the browser where a person would do it:
 *
 *   1. The operator adds a funder organisation and invites its administrator.
 *   2. The administrator sees their organisation and invites a colleague.
 *   3. The colleague's account waits for approval and cannot fund a repair.
 *   4. The operator approves it; the colleague is told and can work.
 *   5. The colleague signs out everywhere from one device; the other is out too.
 *   6. An organisation's administrator has none of the operator's powers.
 *
 * No Solana step is needed: the refusals happen before any transaction.
 */
import { randomUUID } from "node:crypto";
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
} from "@playwright/test";

import { BANK, SECRET, data, makeTeam, openRepair, status } from "./people";

const PASSWORD = `pilot-${Math.random().toString(36).slice(2)}-${Date.now()}`;

test("organisations, approval and signing out everywhere", async ({
  baseURL,
  browser,
}) => {
  test.skip(!SECRET, "Set PILOT_CRON_SECRET to the local server's CRON_SECRET.");
  const origin = baseURL!;
  const team = await makeTeam(origin);
  const { operator, admin, anonymous } = team;
  const shots = process.env.PILOT_SHOTS_DIR;
  const orgName = `Thuto Trust ${team.run}`;
  const extra: APIRequestContext[] = [];
  const context = async () => {
    const made = await playwrightRequest.newContext({ baseURL: origin });
    extra.push(made);
    return made;
  };
  const accept = async (url: string, name: string, email: string) => {
    const made = await context();
    const token = decodeURIComponent(url.split("/invite/")[1]);
    await data(
      await made.post(`/api/invites/${encodeURIComponent(token)}`, {
        data: { displayName: name, email, password: PASSWORD },
      }),
      `accept invite as ${name}`,
    );
    return made;
  };
  const me = async (who: APIRequestContext) =>
    data<{ user: { id: string; pending: boolean; orgAdmin: boolean } } | null>(
      await who.get("/api/auth/session"),
      "session",
    );

  // ---- 1. The operator adds an organisation and invites its administrator ---
  let adminLink = "";
  {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: await operator.storageState(),
    });
    const page = await ctx.newPage();
    await page.goto("/operator/places");
    // The operator's places are in the rail.
    await expect(page.getByTestId("work-rail").getByRole("link")).toHaveText([
      /^Repairs/,
      /^People/,
      "Schools and organisations",
      /^Reports/,
      "Activity",
      "Email and system",
      /^Notifications/,
      "Ask Bona AI",
      "Account",
    ]);

    const orgs = page.getByRole("region", { name: "Organisations" });
    await orgs.getByLabel("Kind").selectOption({ label: "Funder" });
    await orgs.getByLabel("Name").fill(orgName);
    await orgs.getByRole("button", { name: "Add organisation" }).click();
    await expect(orgs.getByTestId("organisation-list")).toContainText(orgName);
    await expect(orgs.getByTestId("organisation-list")).toContainText("Nobody yet");
    // The same name again is refused.
    await orgs.getByLabel("Name").fill(orgName.toUpperCase());
    await orgs.getByRole("button", { name: "Add organisation" }).click();
    await expect(orgs.getByRole("alert")).toContainText("already has that name");

    if (shots) {
      await page.screenshot({
        path: `${shots}/operator-places-1280.png`,
        fullPage: true,
      });
    }
    await page.goto("/operator/people");
    const invite = page.getByRole("region", { name: "Invite someone" });
    await invite.getByLabel("They will be a").selectOption({ label: "Funder" });
    await invite
      .getByLabel("Organisation, if they work for one")
      .selectOption({ label: `${orgName} (Funder)` });
    await invite.getByLabel(`Make them ${orgName}'s administrator`).check();
    await invite.getByRole("button", { name: "Make invite link" }).click();
    adminLink = (
      await invite.getByTestId("one-time-link").locator("p.font-mono").innerText()
    ).trim();
    expect(adminLink).toContain("/invite/");
    if (shots) await page.screenshot({ path: `${shots}/operator-people-1280.png` });
    await ctx.close();
  }
  const orgAdmin = await accept(adminLink, "Fikile Admin", team.mail("orgadmin"));
  expect(await me(orgAdmin)).toMatchObject({ user: { pending: false, orgAdmin: true } });

  // ---- 2. The administrator sees their organisation and invites a colleague --
  let colleagueLink = "";
  {
    const ctx = await browser.newContext({
      viewport: { width: 360, height: 780 },
      storageState: await orgAdmin.storageState(),
    });
    const page = await ctx.newPage();
    await page.goto("/account");
    await expect(page.getByRole("heading", { name: orgName })).toBeVisible();
    await expect(page.getByText("You administer it")).toBeVisible();
    await expect(page.getByTestId("organisation-members")).toContainText(
      "Fikile Admin (you)",
    );
    await page.getByRole("button", { name: "Make invite link" }).click();
    colleagueLink = (
      await page.getByTestId("one-time-link").locator("p.font-mono").innerText()
    ).trim();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "no sideways scroll on the account page at 360px",
    ).toBe(true);
    if (shots)
      await page.screenshot({
        path: `${shots}/account-org-admin-360.png`,
        fullPage: true,
      });
    await ctx.close();
  }
  const colleague = await accept(colleagueLink, "Waiting Funder", team.mail("colleague"));

  // ---- 3. The colleague waits for approval ----------------------------------
  expect((await me(colleague))?.user.pending).toBe(true);
  const { at, budget } = await openRepair(team);
  const terms = { materials: budget.materialsCents, completion: budget.completionCents };
  const refused = await colleague.post(at("/escrow/fund"), { data: terms });
  expect(refused.status()).toBe(403);
  expect(JSON.stringify(await refused.json())).toContain("not approved");
  // And invites nobody meanwhile.
  expect(
    await status(
      await colleague.post("/api/invites", { data: { role: "buyer", note: "x" } }),
    ),
  ).toBe(403);
  {
    const ctx = await browser.newContext({
      viewport: { width: 360, height: 780 },
      storageState: await colleague.storageState(),
    });
    const page = await ctx.newPage();
    await page.goto("/fund");
    await expect(page.getByTestId("pending-notice")).toContainText(
      "BonaWork has not approved your account yet",
    );
    if (shots) await page.screenshot({ path: `${shots}/pending-funder-360.png` });
    await ctx.close();
  }

  // ---- 4. The operator approves, in the browser ------------------------------
  {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: await operator.storageState(),
    });
    const page = await ctx.newPage();
    await page.goto("/operator/people");
    // The rail counts the account that is waiting.
    await expect(
      page.getByTestId("work-rail").getByRole("link", { name: /^People/ }),
    ).toContainText("waiting");
    const row = page
      .getByTestId("account-list")
      .getByRole("listitem")
      .filter({ hasText: team.mail("colleague") });
    await expect(row).toContainText("Waiting for your approval");
    await expect(row).toContainText(orgName);
    await row.getByRole("button", { name: "Approve" }).click();
    await expect(row).not.toContainText("Waiting for your approval");
    await expect(row.getByRole("button", { name: "Approve" })).toHaveCount(0);
    await page.goto("/operator/activity");
    const activity = page.getByTestId("activity-list");
    await expect(activity).toContainText("Account approved");
    await expect(activity).toContainText("Organisation added");
    await expect(activity).not.toContainText("/invite/");
    if (shots) await activity.screenshot({ path: `${shots}/operator-activity-1280.png` });
    await ctx.close();
  }
  expect((await me(colleague))?.user.pending).toBe(false);
  const notes = await data<{ items: { kind: string }[] }>(
    await colleague.get("/api/notifications"),
    "notifications",
  );
  expect(notes.items.some((n) => n.kind === "account_approved")).toBe(true);
  // Approved, the funder gets past the approval check. A wrong offer (bank) or
  // amount (escrow) shows it got that far.
  expect(
    await status(
      BANK
        ? await colleague.post(at("/payments"), {
            data: {
              action: "commit",
              offerHash: "0".repeat(64),
              understood: true,
              requestId: randomUUID(),
            },
          })
        : await colleague.post(at("/escrow/fund"), {
            data: { materials: 0, completion: 0 },
          }),
    ),
  ).toBe(BANK ? 409 : 422);

  // ---- 5. Signing out everywhere --------------------------------------------
  const phone = await context();
  await data(
    await phone.post("/api/auth/session", {
      data: { email: team.mail("colleague"), password: PASSWORD },
    }),
    "sign in on a second device",
  );
  expect((await me(phone))?.user.pending).toBe(false);
  {
    const ctx = await browser.newContext({
      viewport: { width: 360, height: 780 },
      storageState: await colleague.storageState(),
    });
    const page = await ctx.newPage();
    await page.goto("/account");
    await page.getByRole("button", { name: "Sign out everywhere" }).click();
    await page.waitForURL("**/sign-in");
    await ctx.close();
  }
  expect(await me(phone)).toBeNull();
  expect(await me(colleague)).toBeNull();
  // The password still signs in.
  await data(
    await phone.post("/api/auth/session", {
      data: { email: team.mail("colleague"), password: PASSWORD },
    }),
    "sign in again",
  );

  // ---- 6. An administrator is not an operator --------------------------------
  for (const path of [
    "/api/operator/organisations",
    "/api/operator/audit",
    "/api/operator/accounts",
    "/api/operator/repairs",
  ]) {
    expect(await status(await orgAdmin.get(path)), path).toBe(403);
    expect(await status(await anonymous.get(path)), path).toBe(401);
  }
  const adminId = (await me(orgAdmin))!.user.id;
  expect(
    await status(
      await admin.post("/api/operator/accounts", {
        data: { action: "sign_out", userId: adminId },
      }),
    ),
  ).toBe(403);
  // The operator can sign anyone out.
  await data(
    await operator.post("/api/operator/accounts", {
      data: { action: "sign_out", userId: adminId },
    }),
    "operator signs the administrator out everywhere",
  );
  expect(await me(orgAdmin)).toBeNull();

  for (const made of extra) await made.dispose();
  await team.dispose();
});
