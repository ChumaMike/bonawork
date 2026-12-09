/**
 * The pilot's own road, with no Solana step: a community report sent from a
 * phone without an account, approved by an operator, quoted, committed to by a
 * funder, checked twice, paid by bank and printed. Then what goes wrong: an
 * objection, a payment that never arrives, the wrong person at every step, and
 * the same request sent again.
 *
 * Runs against a server in bank mode (the default) with a 60-second waiting
 * time. See docs/TESTING_PILOT.md.
 */
import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import sharp from "sharp";

import {
  BANK,
  SECRET,
  data,
  makeTeam,
  mine,
  openRepair,
  reviewOf,
  status,
  type Team,
} from "./people";

test.skip(!SECRET || !BANK, "Needs PILOT_CRON_SECRET and a server in bank mode.");

const shots = process.env.PILOT_SHOTS_DIR;
const WAIT = 60_000;
let shade = 10;

/** A real JPEG of its own colour, with a GPS position in it. */
const jpeg = () =>
  sharp({
    create: {
      width: 900,
      height: 600,
      channels: 3,
      background: { r: (shade += 7) % 255, g: 120, b: 90 },
    },
  })
    .withExif({ IFD0: { Make: "PilotPhone" }, IFD3: { GPSLatitudeRef: "S" } })
    .jpeg()
    .toBuffer();

const photo = async (name = "photo.jpg") => ({
  name,
  mimeType: "image/jpeg",
  buffer: await jpeg(),
});

async function phone(browser: Browser, who: APIRequestContext | null, width = 360) {
  const context = await browser.newContext({
    viewport: { width, height: 780 },
    ...(who ? { storageState: await who.storageState() } : {}),
  });
  return context.newPage();
}

/** Opens a page at both widths: no sideways scroll, and a picture when asked. */
async function look(
  browser: Browser,
  who: APIRequestContext | null,
  path: string,
  name: string,
  ready: string | RegExp,
) {
  for (const width of [360, 1280]) {
    const page = await phone(browser, who, width);
    await page.goto(path);
    await expect(
      page.getByRole("main").getByText(ready).filter({ visible: true }).first(),
    ).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState("networkidle");
    if (shots) {
      await page.screenshot({ path: `${shots}/${name}-${width}.png`, fullPage: true });
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${name} at ${width}px scrolls sideways`,
    ).toBeLessThanOrEqual(width);
    await page.context().close();
  }
}

type View = {
  offer: { offerHash: string; totalCents: number } | null;
  commitment: {
    checks: { state: string; work: string; amountCents: number }[];
    evidence: [string[], string[]];
    transfers: { id: string }[] | null;
  } | null;
  history: { entries: { kind: string }[]; intact: boolean } | null;
};

const bank = (team: Team, id: string) => {
  const path = `/api/issues/${id}/payments`;
  const see = async (who: APIRequestContext) =>
    data<View>(await who.get(path), "payments");
  const send = (
    who: APIRequestContext,
    body: Record<string, unknown>,
    requestId: string = randomUUID(),
  ) => who.post(path, { data: { requestId, ...body } });
  const act = async (who: APIRequestContext, body: Record<string, unknown>) =>
    data<View>(await send(who, body), String(body.action));
  const file = async (who: APIRequestContext, document: string, milestone: 0 | 1) =>
    data<{ items: { id: string; document: string; yours: boolean }[] }>(
      await who.post(`/api/issues/${id}/case-evidence`, {
        multipart: { document, milestone: String(milestone), evidence: await photo() },
      }),
      `add ${document}`,
    );
  const sign = async (reference: string, index: 0 | 1) => {
    const { commitment } = await see(team.reviewer);
    return {
      action: "sign",
      index,
      review: reviewOf(reference, index),
      evidence: commitment!.evidence[index],
    };
  };
  const start = async () => {
    const { offer } = await see(team.funder);
    await act(team.funder, {
      action: "commit",
      offerHash: offer!.offerHash,
      understood: true,
    });
    await act(team.contractor, { action: "start", understood: true });
    await data(
      await team.operator.post("/api/operator/repairs", {
        data: { repairId: id, reviewerId: team.reviewerId },
      }),
      "assign reviewer",
    );
  };
  const ask = async (index: 0 | 1) => {
    await file(team.contractor, index === 0 ? "delivery" : "completion", index);
    await act(team.contractor, { action: "ask", index, note: "Ready to be checked." });
  };
  /** Waits out the school's time to object. */
  const untilDue = (index: 0 | 1) =>
    expect
      .poll(async () => (await see(team.funder)).commitment?.checks[index].state, {
        timeout: WAIT + 30_000,
        intervals: [5_000],
      })
      .toBe("payment_due");
  const proofId = async () => {
    const { items } = await data<{
      items: { id: string; document: string }[];
    }>(await team.funder.get(`/api/issues/${id}/case-evidence`), "files");
    return items.filter((i) => i.document === "payment_document").at(-1)!.id;
  };
  return { see, send, act, file, sign, start, ask, untilDue, proofId };
};

/** Nothing about the danger choice leaves the phone. */
async function askAboutDanger(page: Page) {
  const posted: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posted.push(r.url());
  });
  await page.goto("/report");
  await page.getByRole("button", { name: /Someone is being hurt or in danger/ }).click();
  const help = page.getByTestId("danger-help");
  for (const number of ["116", "10111", "0800428428"]) {
    await expect(help.locator(`a[href="tel:${number}"]`)).toBeVisible();
  }
  if (shots) await page.screenshot({ path: `${shots}/danger-360.png`, fullPage: true });
  expect(posted.filter((url) => url.includes("/api/reports"))).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("hurt");
  await page.getByRole("button", { name: "Back" }).click();
}

test("a community report, through approval, quote and bank payment, to the printed report", async ({
  baseURL,
  browser,
}) => {
  const team = await makeTeam(baseURL!);
  const { anonymous, operator, admin, funder, contractor, reviewer } = team;

  // ---- A parent reports it from a phone, signed out, on a bad connection ---
  const page = await phone(browser, null);
  await askAboutDanger(page);
  await page.getByRole("button", { name: /Something is broken/ }).click();
  await page.getByLabel("Find your school").fill(team.school.name);
  await page.getByRole("button", { name: new RegExp(team.school.name) }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio").first().check();
  await page
    .getByLabel("Say what is broken")
    .fill("Lindiwexample broke the tap. The tap by Grade 4 runs all day.");
  if (shots) await page.screenshot({ path: `${shots}/report-360.png`, fullPage: true });
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Choose photos").setInputFiles(await photo("tap.jpg"));
  await expect(page.getByText("Photo 1")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  // The reply to the first send is lost after the server saved the report.
  let sends = 0;
  await page.route("**/api/reports", async (route) => {
    if (route.request().method() === "POST" && (sends += 1) === 1) {
      await route.fetch();
      await route.abort("internetdisconnected");
    } else await route.continue();
  });
  let uploads = 0;
  await page.route("**/evidence", async (route) => {
    if (route.request().method() === "POST" && (uploads += 1) === 1) {
      await route.abort("internetdisconnected");
    } else await route.continue();
  });
  await page.getByRole("button", { name: "Send the report" }).click();
  await expect(page.getByText(/There is no connection/)).toBeVisible();
  await page.getByRole("button", { name: "Send the report" }).click();
  await expect(page.getByText(/This photo was not sent/)).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(/This photo was not sent|Sending this photo/)).toHaveCount(
    0,
  );
  const reference = (await page.getByTestId("receipt-reference").innerText()).trim();
  if (shots) await page.screenshot({ path: `${shots}/receipt-360.png`, fullPage: true });
  await page.context().close();

  const atSchool = (await mine(admin)).filter((r) => r.reference === reference);
  expect(atSchool, "two sends made one report").toHaveLength(1);
  expect((await mine(admin)).length).toBe(1);
  const { id } = atSchool[0];
  const at = (path: string) => `/api/issues/${id}${path}`;

  // The school sees the photo, without its position; nobody else may add one.
  const files = await data<{ items: { id: string }[] }>(
    await admin.get(at("/case-evidence")),
    "files",
  );
  expect(files.items).toHaveLength(1);
  const stored = await (
    await admin.get(`/api/evidence/${files.items[0].id}/file`)
  ).body();
  expect(stored.includes("PilotPhone")).toBe(false);
  expect(stored.includes("Exif")).toBe(false);
  expect(
    await status(
      await anonymous.post(at("/evidence"), {
        multipart: { purpose: "problem", evidence: await photo() },
      }),
    ),
  ).toBe(403);

  // ---- Private until an operator approves the words ------------------------
  const publicText = async () => (await anonymous.get(at(""))).text();
  expect(await publicText()).not.toContain("Lindiwexample");
  const decide = {
    reportId: id,
    decision: "approve",
    title: "A tap runs all day",
    description: "The tap by Grade 4 runs all day.",
    location: "",
  };
  for (const who of [anonymous, admin, funder, contractor, reviewer]) {
    expect([401, 403]).toContain(
      await status(await who.post("/api/reports/moderation", { data: decide })),
    );
  }
  await look(browser, operator, "/operator/reports", "operator-reports", reference);
  {
    const desk = await phone(browser, operator, 1280);
    await desk.goto("/operator/reports");
    const card = desk.getByTestId("report-to-check").filter({ hasText: reference });
    await card.getByLabel("Title").fill(decide.title);
    await card.getByLabel("Description").fill(decide.description);
    await card.getByRole("button", { name: "Approve the edited words" }).click();
    await expect(card).toHaveCount(0);
    await desk.context().close();
  }
  expect(await publicText()).toContain("A tap runs all day");
  expect(await publicText()).not.toContain("Lindiwexample");

  // ---- The school takes it on, names a contractor and accepts a quote ------
  await look(browser, admin, `/school/reports/${id}`, "school-new-report", reference);
  await data(
    await admin.post(at("/assessment"), { data: { note: "We take this on." } }),
    "take it on",
  );
  await data(
    await admin.post(at("/parties"), {
      data: { role: "contractor", email: team.mail("contractor") },
    }),
    "name contractor",
  );
  const quotes = `/api/repairs/${id}/quotes`;
  const quote = {
    lines: [
      { description: "Tap", quantity: 1, kind: "material", unitPriceCents: 40_000 },
      { description: "Labour", quantity: 1, kind: "service", unitPriceCents: 60_000 },
    ],
    note: "Two days of work.",
  };
  for (const who of [anonymous, admin, funder, reviewer]) {
    expect([401, 403]).toContain(await status(await who.post(quotes, { data: quote })));
  }
  await data(await contractor.post(quotes, { data: quote }), "send quote");
  await look(
    browser,
    admin,
    `/school/reports/${id}`,
    "school-quote",
    "Two days of work.",
  );
  {
    const school = await phone(browser, admin);
    await school.goto(`/school/reports/${id}`);
    await school
      .getByRole("button", { name: /Accept/ })
      .first()
      .click();
    await expect
      .poll(async () => (await mine(admin)).find((r) => r.id === id)?.stage)
      .toBe("needs_funder");
    await school.context().close();
  }

  // ---- The funder commits and the contractor starts, on their phones -------
  const b = bank(team, id);
  const repairPage = `/issues/${id}/escrow`;
  await look(browser, funder, "/fund", "funder-open", "A tap runs all day");
  await look(
    browser,
    funder,
    repairPage,
    "funder-commit",
    "Commit to pay for this repair",
  );
  {
    const f = await phone(browser, funder);
    await f.goto(repairPage);
    const form = f.getByTestId("commit-form");
    await form.getByRole("button", { name: "Commit to pay" }).click();
    await expect(form.getByRole("alert")).toContainText("Tick the box");
    await form.getByRole("checkbox").check();
    await form.getByRole("button", { name: "Commit to pay" }).click();
    await expect(f.getByText(/The funder committed to pay/).first()).toBeVisible();
    await f.context().close();
  }
  expect(await status(await contractor.post(quotes, { data: quote }))).toBe(409);
  expect(
    await status(await admin.post(at("/budget"), { data: { lines: quote.lines } })),
  ).toBe(409);
  await look(browser, contractor, repairPage, "contractor-start", "Before you start");
  {
    const c = await phone(browser, contractor);
    await c.goto(repairPage);
    const form = c.getByTestId("start-form");
    await form.getByRole("checkbox").check();
    await form.getByRole("button", { name: "I am starting" }).click();
    await expect(c.getByTestId("ask-form")).toBeVisible();
    await c.context().close();
  }
  await data(
    await operator.post("/api/operator/repairs", {
      data: { repairId: id, reviewerId: team.reviewerId },
    }),
    "assign reviewer",
  );
  await b.ask(0);

  // ---- The reviewer's latest answers are the only ones that can be signed --
  await look(browser, reviewer, "/checks", "reviewer-checks", reference);
  {
    const r = await phone(browser, reviewer);
    await r.goto(repairPage);
    const review = r.getByTestId("bank-review");
    await review.getByRole("button", { name: "Open the checklist" }).click();
    const sign = review.getByRole("button", { name: "Sign Check 1" });
    await expect(review.getByLabel("Looks right").first()).toBeVisible();
    for (const choice of await review.getByLabel("Looks right").all()) {
      await choice.check();
    }
    await expect(sign).toBeEnabled();
    await review.getByLabel("Problem").first().check();
    await expect(sign).toBeDisabled();
    await r.reload();
    await expect(sign, "the change is kept after a reload").toBeDisabled();
    if (shots) {
      await r.screenshot({ path: `${shots}/reviewer-sign-360.png`, fullPage: true });
    }
    await review.getByLabel("Looks right").first().check();
    await sign.click();
    await expect(r.getByText(/Signed by the reviewer/).first()).toBeVisible();
    await r.context().close();
  }

  // ---- Paid by bank, in the funder's own words and the contractor's --------
  await b.untilDue(0);
  await look(
    browser,
    funder,
    repairPage,
    "funder-pay",
    "Check the account before you pay",
  );
  {
    const f = await phone(browser, funder);
    await f.goto(repairPage);
    const form = f.getByTestId("sent-form");
    await form.getByRole("checkbox").first().check();
    await form.getByLabel("Proof of payment").setInputFiles(await photo("proof.jpg"));
    await expect(form.getByText(/is attached/)).toBeVisible();
    await form.getByRole("button", { name: "I have sent the money" }).click();
    await expect(
      f.getByText(/The funder says they sent the money/).first(),
    ).toBeVisible();
    await f.context().close();
  }
  await look(
    browser,
    contractor,
    repairPage,
    "contractor-received",
    "Has the money arrived?",
  );
  {
    const c = await phone(browser, contractor);
    await c.goto(repairPage);
    const form = c.getByTestId("received-form");
    await form.getByRole("checkbox").check();
    await form.getByRole("button", { name: "Confirm what arrived" }).click();
    await expect(
      c.getByText(/The contractor confirmed the money arrived/).first(),
    ).toBeVisible();
    await c.context().close();
  }

  // ---- Check 2: the school first, then the reviewer ------------------------
  await b.ask(1);
  expect(await status(await b.send(reviewer, await b.sign(reference, 1)))).toBe(409);
  await look(browser, admin, repairPage, "school-finished", "Is the job finished?");
  await data(
    await admin.post(at("/repair-claim"), {
      multipart: { note: "The tap closes and does not leak." },
    }),
    "school confirms",
  );
  await b.act(reviewer, await b.sign(reference, 1));
  const issue = async () =>
    (await data<{ status: string }>(await anonymous.get(at("")), "issue")).status;
  expect(await issue(), "not verified while the school can object").not.toBe(
    "independently_verified",
  );
  // No daily job runs here: opening the public page is enough.
  await expect
    .poll(issue, { timeout: WAIT + 30_000, intervals: [5_000] })
    .toBe("independently_verified");
  await b.file(funder, "payment_document", 1);
  const { commitment } = await b.see(funder);
  await b.act(funder, {
    action: "sent",
    index: 1,
    evidenceId: await b.proofId(),
    amountCents: commitment!.checks[1].amountCents,
    reference: "TAP C2",
    sentOn: new Date().toISOString().slice(0, 10),
    accountConfirmed: true,
  });
  const waiting = await b.see(contractor);
  await b.act(contractor, {
    action: "received",
    index: 1,
    transferId: waiting.commitment!.transfers!.at(-1)!.id,
    receivedCents: commitment!.checks[1].amountCents,
  });
  expect((await mine(funder)).find((r) => r.id === id)?.stage).toBe("finished");
  expect((await b.see(funder)).history?.intact).toBe(true);

  // ---- The final report, for its people only, in public words --------------
  const paper = `/api/repairs/${id}/report`;
  expect(await status(await anonymous.get(paper))).toBe(401);
  expect(await status(await team.otherFunder.get(paper))).toBe(403);
  for (const who of [admin, funder, contractor, reviewer]) {
    const text = await (await who.get(paper)).text();
    expect(text).toContain("A tap runs all day");
    expect(text).not.toContain("Lindiwexample");
  }
  await look(browser, funder, `/fund/report/${id}`, "final-report", "A tap runs all day");
  await look(browser, funder, "/fund/summary", "funder-summary", reference);
  await look(browser, contractor, "/jobs", "contractor-jobs", reference);
  await look(browser, admin, "/school", "school-home", team.school.name);
  await look(browser, null, `/issues/${id}`, "public-issue", "A tap runs all day");
  await look(browser, null, "/", "home", "every step checked.");
  if (shots) {
    // The case trail tips up as the page scrolls: one picture before, one after.
    const home = await phone(browser, null, 1280);
    await home.goto("/");
    await home.waitForTimeout(2_500);
    await home.screenshot({ path: `${shots}/home-top-1280.png` });
    await home.mouse.wheel(0, 520);
    await home.waitForTimeout(600);
    await home.screenshot({ path: `${shots}/home-scrolled-1280.png` });
    await home.context().close();
  }
  await look(browser, null, "/sign-up", "sign-up", "Make a BonaWork account");
  await look(browser, null, "/privacy", "privacy", "Privacy");
  await look(browser, null, "/terms", "terms", "Terms of use");
  await team.dispose();
});

test("an objection, a payment that never arrives, wrong people and repeated requests", async ({
  baseURL,
  browser,
}) => {
  const team = await makeTeam(baseURL!);
  const { anonymous, operator, admin, funder, otherFunder, contractor, reviewer } = team;
  const { repair, reference } = await openRepair(team);
  const b = bank(team, repair.id);
  const note = "This is what we see at the school.";

  // ---- Only a funder commits, and a repeat changes nothing -----------------
  const { offer } = await b.see(funder);
  const commit = { action: "commit", offerHash: offer!.offerHash, understood: true };
  expect(await status(await b.send(anonymous, commit))).toBe(401);
  for (const who of [admin, contractor, reviewer, operator]) {
    expect(await status(await b.send(who, commit))).toBe(403);
  }
  const once = randomUUID();
  const both = await Promise.all([
    b.send(funder, commit, once),
    b.send(funder, commit, once),
  ]);
  expect(both.map((r) => r.status())).toEqual([201, 201]);
  expect(
    (await b.see(funder)).history!.entries.filter((e) => e.kind === "committed"),
  ).toHaveLength(1);
  expect(await status(await b.send(otherFunder, commit))).toBe(403);
  // Someone else cannot reuse the request's id.
  expect([403, 409]).toContain(
    await status(await b.send(contractor, { action: "start", understood: true }, once)),
  );
  await b.act(contractor, { action: "start", understood: true });
  await data(
    await operator.post("/api/operator/repairs", {
      data: { repairId: repair.id, reviewerId: team.reviewerId },
    }),
    "assign reviewer",
  );

  // ---- Each step belongs to one person -------------------------------------
  const ask = { action: "ask", index: 0, note };
  for (const who of [admin, funder, reviewer, operator]) {
    expect(await status(await b.send(who, ask))).toBe(403);
  }
  expect(await status(await b.send(contractor, ask)), "no proof yet").toBe(409);
  await b.ask(0);
  for (const who of [admin, funder, contractor, operator]) {
    expect(await status(await b.send(who, await b.sign(reference, 0)))).toBe(403);
  }
  await b.act(reviewer, await b.sign(reference, 0));

  // ---- The school objects; only an operator decides ------------------------
  const object = { action: "object", index: 0, note };
  for (const who of [funder, contractor, reviewer, operator]) {
    expect(await status(await b.send(who, object))).toBe(403);
  }
  await b.act(admin, object);
  const page = `/issues/${repair.id}/escrow`;
  await look(browser, operator, "/operator", "operator-objection", reference);
  await look(
    browser,
    operator,
    page,
    "operator-decide",
    "Decide the objection to Check 1",
  );
  const decision = { action: "decide", index: 0, outcome: "recheck", note };
  for (const who of [admin, funder, contractor, reviewer]) {
    expect(await status(await b.send(who, decision))).toBe(403);
  }
  // Longer than the waiting time: an objection keeps the payment from falling due.
  await new Promise((resolve) => setTimeout(resolve, WAIT + 5_000));
  expect((await b.see(funder)).commitment!.checks[0]).toMatchObject({
    state: "committed",
    work: "objected",
  });
  await b.act(operator, decision);
  await b.act(reviewer, await b.sign(reference, 0));
  await b.untilDue(0);

  // ---- The funder says it was sent; it never arrives -----------------------
  await b.file(funder, "payment_document", 0);
  const { commitment } = await b.see(funder);
  const sent = {
    action: "sent",
    index: 0,
    evidenceId: await b.proofId(),
    amountCents: commitment!.checks[0].amountCents,
    reference: "DRAIN C1",
    sentOn: new Date().toISOString().slice(0, 10),
    accountConfirmed: true,
  };
  for (const who of [admin, otherFunder, contractor, reviewer, operator]) {
    expect(await status(await b.send(who, sent))).toBe(403);
  }
  await b.act(funder, sent);
  const { transfers } = (await b.see(contractor)).commitment!;
  expect(
    (await b.see(reviewer)).commitment!.transfers,
    "not for the reviewer",
  ).toBeNull();
  const missing = {
    action: "not_received",
    index: 0,
    transferId: transfers!.at(-1)!.id,
    note: "There is nothing in my account.",
  };
  expect(await status(await b.send(funder, missing))).toBe(403);
  await b.act(contractor, missing);
  expect((await b.see(funder)).commitment!.checks[0].state).toBe("problem_reported");
  // The work does not go on, and the public is not told who has not paid.
  expect(await status(await b.send(contractor, { ...ask, index: 1 }))).toBe(409);
  expect(await (await anonymous.get(`/api/issues/${repair.id}`)).text()).not.toMatch(
    /nothing in my account|not arrive|problem_reported/,
  );
  const told = await data<{ items: { kind: string }[] }>(
    await operator.get("/api/notifications"),
    "notes",
  );
  expect(told.items.map((n) => n.kind)).toContain("bank_not_arrived");
  await look(browser, funder, page, "funder-problem", /problem with this payment/);
  await look(browser, operator, "/operator/health", "operator-health", "System");
  await team.dispose();
});
