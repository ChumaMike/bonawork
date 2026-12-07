/**
 * A repair that does not go to plan, on Solana devnet:
 *
 *   1. A funder starts and never sends the money. After the funding deadline
 *      the school cancels it and a second funder locks the money.
 *   2. The reviewer does not approve Check 1. The contractor asks again.
 *   3. The reviewer signs. The school objects, in the browser. The money stays
 *      frozen past the waiting time. The operator sends it back; the reviewer
 *      signs again and it is released.
 *   4. The reviewer signs Check 2. The school objects. The operator, in the
 *      browser, returns that check's money to the funder.
 *
 * The local server must run with short times (see docs/TESTING_PILOT.md):
 * BONAWORK_PILOT_CHALLENGE_SECONDS=60 and BONAWORK_FUNDING_SECONDS=60.
 */
import { expect, test, type APIRequestContext } from "@playwright/test";

import {
  BANK,
  SECRET,
  data,
  makeTeam,
  mine,
  openRepair,
  randomWallet,
  reviewOf,
  signCheck,
  status,
} from "./people";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a repair that does not go to plan", async ({ baseURL, browser }) => {
  test.skip(!SECRET, "Set PILOT_CRON_SECRET to the local server's CRON_SECRET.");
  test.skip(BANK, "Set PILOT_PAYMENTS=escrow_sandbox, on a server in that mode.");
  const team = await makeTeam(baseURL!);
  const { anonymous, operator, admin, funder, otherFunder, contractor, reviewer } = team;
  const { repair, at, budget, reference } = await openRepair(team, {
    check1Days: 10,
    check2Days: 30,
  });
  const shots = process.env.PILOT_SHOTS_DIR;
  const repairPage = `/issues/${repair.id}/escrow`;
  const stageOf = async (who: APIRequestContext) =>
    (await mine(who)).find((r) => r.id === repair.id);
  const publicStatus = async () =>
    (
      await data<{ status: string }>(
        await anonymous.get(`/api/issues/${repair.id}`),
        "issue",
      )
    ).status;

  // The school set the deadlines; BonaWork sets the waiting time.
  expect(budget).toMatchObject({ check1Days: 10, check2Days: 30 });
  expect(
    budget.pilot?.challengeSeconds,
    "start the server with the short test times",
  ).toBe(60);
  // A deadline the wrong way round is refused.
  expect(
    await status(
      await admin.post(at("/budget"), {
        data: {
          lines: [
            {
              description: "Pipe",
              quantity: 1,
              kind: "material",
              unitPriceCents: 10_000,
            },
          ],
          check1Days: 20,
          check2Days: 5,
        },
      }),
    ),
  ).toBe(422);

  await data(
    await operator.post("/api/operator/repairs", {
      data: { repairId: repair.id, reviewerId: team.reviewerId },
    }),
    "assign reviewer",
  );

  // ---- 1. Funding that is started and never completed ----------------------
  const terms = { materials: budget.materialsCents, completion: budget.completionCents };
  await data(
    await funder.post(at("/escrow/fund/wallet"), {
      data: { ...terms, funderWallet: randomWallet() },
    }),
    "first funder starts and does not send the money",
  );
  expect(await stageOf(funder)).toMatchObject({ stage: "funding" });
  // Nobody else can fund it meanwhile, and it cannot be cancelled before the deadline.
  expect(await status(await otherFunder.post(at("/escrow/fund"), { data: terms }))).toBe(
    403,
  );
  expect(await status(await admin.post(at("/escrow/cancel")))).toBeGreaterThanOrEqual(
    400,
  );
  expect(await status(await contractor.post(at("/escrow/cancel")))).toBe(403);
  await expect
    .poll(async () => status(await admin.post(at("/escrow/cancel"))), {
      timeout: 180_000,
      intervals: [20_000, 10_000],
      message: "the school cancels once the funding deadline has passed",
    })
    .toBeLessThan(300);
  expect(await stageOf(admin)).toMatchObject({ stage: "needs_funder" });
  await data(
    await otherFunder.post(at("/escrow/fund"), { data: terms }),
    "second funder locks the money",
  );
  expect(await stageOf(otherFunder)).toMatchObject({ stage: "needs_claim", check: 1 });
  expect(await stageOf(funder)).toBeUndefined();

  // ---- 2. The reviewer does not approve; the contractor asks again ---------
  await data(
    await contractor.post(at("/escrow/claim"), {
      data: { index: 0, note: "Pipe delivered." },
    }),
    "ask for check 1",
  );
  expect(
    await status(
      await contractor.post(at("/escrow/reject"), {
        data: { index: 0, reasons: "I would like to reject my own work, please." },
      }),
    ),
  ).toBe(403);
  await data(
    await reviewer.post(at("/escrow/reject"), {
      data: { index: 0, reasons: "The pipe on site is 50 mm. The job says 110 mm." },
    }),
    "reviewer: not approved yet",
  );
  expect(await stageOf(contractor)).toMatchObject({ stage: "needs_fix", yourMove: true });
  // A check marked as not approved cannot be signed.
  expect(
    await status(
      await reviewer.post(at("/escrow/verify/prepare"), {
        data: { index: 0, review: reviewOf(reference, 0) },
      }),
    ),
  ).toBe(409);
  await data(
    await contractor.post(at("/escrow/claim"), {
      data: { index: 0, note: "Swapped for 110 mm pipe. Delivery note attached." },
    }),
    "contractor asks for check 1 again",
  );
  expect(await stageOf(reviewer)).toMatchObject({ stage: "needs_check", yourMove: true });

  // ---- 3. Signed, objected to in the browser, sent back, signed again -------
  await signCheck(reviewer, at, reference, 0);
  const signedAt = Date.now();
  // Only the school objects.
  for (const who of [otherFunder, contractor, reviewer]) {
    expect(
      await status(
        await who.post(at("/escrow/dispute"), {
          data: { index: 0, reason: "I object to this check for my own reasons." },
        }),
      ),
    ).toBe(403);
  }
  {
    const context = await browser.newContext({
      viewport: { width: 360, height: 780 },
      storageState: await admin.storageState(),
    });
    const page = await context.newPage();
    await page.goto(repairPage);
    const form = page.getByTestId("object-form");
    await expect(form).toBeVisible();
    await expect(form).toContainText("left to object");
    if (shots) await form.screenshot({ path: `${shots}/object-school-360.png` });
    await form
      .getByLabel("What is wrong?")
      .fill("Half of the pipes delivered are cracked.");
    await form.getByRole("button", { name: "Object to Check 1" }).click();
    const history = page
      .getByTestId("exceptions-check-1")
      .getByTestId("exception-history");
    await expect(history).toContainText("The school objected to Check 1", {
      timeout: 60_000,
    });
    await expect(history).toContainText("Waiting for BonaWork to decide.");
    await expect(page.getByTestId("object-form")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "no sideways scroll at 360px",
    ).toBe(true);
    await context.close();
  }
  for (const who of [admin, otherFunder, contractor, reviewer]) {
    expect(await stageOf(who)).toMatchObject({
      stage: "disputed",
      check: 1,
      yourMove: false,
    });
  }
  expect(await publicStatus()).toBe("disputed");
  // The public record says it happened, not what was said.
  const issue = await data<{ timeline: { note: string }[] }>(
    await anonymous.get(`/api/issues/${repair.id}`),
    "public issue",
  );
  const notes = issue.timeline.map((t) => t.note).join(" | ");
  expect(notes).toContain("The school objected to Check 1");
  expect(notes).not.toMatch(/cracked|50 mm/);
  // The words are for the repair's people only.
  expect(await status(await anonymous.get(at("/exceptions")))).toBe(401);
  expect(await status(await funder.get(at("/exceptions")))).toBe(403);

  // Past the waiting time the money is still frozen.
  await sleep(Math.max(0, 75_000 - (Date.now() - signedAt)));
  expect(
    await status(await anonymous.post(at("/escrow/release"), { data: { index: 0 } })),
  ).toBeGreaterThanOrEqual(400);

  // Only an operator decides, and a decision is never a release.
  const decision = (outcome: string) => ({
    index: 0,
    outcome,
    decision: "The photos show the cracked pipes were replaced before the visit.",
  });
  for (const who of [admin, otherFunder, contractor, reviewer]) {
    expect(
      await status(
        await who.post(at("/escrow/dispute/decide"), { data: decision("refund") }),
      ),
    ).toBe(403);
  }
  expect(
    await status(
      await operator.post(at("/escrow/dispute/decide"), { data: decision("release") }),
    ),
  ).toBe(422);
  await data(
    await operator.post(at("/escrow/dispute/decide"), { data: decision("recheck") }),
    "operator sends check 1 back to the reviewer",
  );
  expect(await stageOf(reviewer)).toMatchObject({ stage: "needs_check", check: 1 });
  expect(await publicStatus()).not.toBe("disputed");
  await signCheck(reviewer, at, reference, 0);
  await expect
    .poll(
      async () =>
        status(await anonymous.post(at("/escrow/release"), { data: { index: 0 } })),
      { timeout: 180_000, intervals: [15_000] },
    )
    .toBeLessThan(300);

  // ---- 4. Check 2: signed, objected to, refunded in the browser ------------
  await data(
    await contractor.post(at("/escrow/claim"), {
      data: { index: 1, note: "Drain relaid." },
    }),
    "ask for check 2",
  );
  await data(
    await admin.post(at("/repair-claim"), {
      multipart: { note: "The contractor says it is done." },
    }),
    "school confirms the job is finished",
  );
  await signCheck(reviewer, at, reference, 1);
  expect(await publicStatus()).toBe("independently_verified");
  await data(
    await admin.post(at("/escrow/dispute"), {
      data: { index: 1, reason: "The drain blocked again the next morning." },
    }),
    "school objects to check 2",
  );
  expect(await publicStatus()).toBe("disputed");
  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: await operator.storageState(),
    });
    const page = await context.newPage();
    await page.goto("/operator");
    await expect(page.getByRole("region", { name: "Repairs" })).toContainText(
      /objections? needs? your decision/,
    );
    await page.goto(repairPage);
    const form = page.getByTestId("decide-form");
    await expect(form).toBeVisible();
    await expect(form).toContainText("You cannot release money from here.");
    const said = page.getByTestId("exceptions-check-2").getByTestId("exception-history");
    await expect(said).toContainText("The drain blocked again the next morning.");
    // The earlier objection sits with the check it was about.
    await page.getByTestId("step-check-1").locator("summary").click();
    await expect(page.getByTestId("exceptions-check-1")).toContainText(
      "Decided: sent back to the reviewer for a fresh look.",
    );
    if (shots) {
      await page
        .getByTestId("step-check-2")
        .screenshot({ path: `${shots}/decide-operator-1280.png` });
    }
    await form
      .getByLabel("The reason for your decision")
      .fill("A second visit confirmed the drain is still blocked.");
    await form.getByRole("button", { name: "Refund this check to the funder" }).click();
    await expect(said).toContainText(
      "Decided: this check's money went back to the funder.",
      { timeout: 90_000 },
    );
    await expect(page.getByTestId("decide-form")).toHaveCount(0);
    await context.close();
  }
  expect(await stageOf(otherFunder)).toMatchObject({ stage: "refunded", check: 2 });
  expect(await publicStatus()).toBe("disputed");
  expect(
    await status(await anonymous.post(at("/escrow/release"), { data: { index: 1 } })),
  ).toBeGreaterThanOrEqual(400);

  // ---- The record, as the contractor sees it --------------------------------
  type Entries = { entries: { kind: string; status?: string; answered?: boolean }[] };
  const seen = await data<Entries>(await contractor.get(at("/exceptions")), "exceptions");
  expect(seen.entries).toMatchObject([
    { kind: "cancelled_funding" },
    { kind: "rejection", answered: true },
    { kind: "dispute", status: "recheck" },
    { kind: "dispute", status: "refunded" },
  ]);
  const escrow = await data<{ transactions: { step: string; index?: number }[] }>(
    await anonymous.get(at("/escrow")),
    "public escrow",
  );
  const steps = escrow.transactions.map((t) => `${t.step}${t.index ?? ""}`);
  expect(steps.filter((s) => s.startsWith("claim"))).toEqual([
    "claim0",
    "claim0",
    "claim1",
  ]);
  expect(steps).toEqual(
    expect.arrayContaining([
      "dispute0",
      "resolve_recheck0",
      "release0",
      "dispute1",
      "resolve_refund1",
    ]),
  );
  expect(steps).not.toContain("release1");

  // ---- Notifications -------------------------------------------------------
  type Notes = { items: { kind: string; repair: { id: string } | null }[] };
  const kindsOf = async (who: APIRequestContext) =>
    (await data<Notes>(await who.get("/api/notifications"), "notifications")).items
      .filter((n) => n.repair?.id === repair.id)
      .map((n) => n.kind);
  const forContractor = await kindsOf(contractor);
  expect(forContractor.filter((k) => k === "check_rejected")).toHaveLength(1);
  expect(forContractor.filter((k) => k === "dispute_opened")).toHaveLength(2);
  expect(forContractor.filter((k) => k === "dispute_decided")).toHaveLength(2);
  expect((await kindsOf(operator)).filter((k) => k === "dispute_opened")).toHaveLength(2);
  expect((await kindsOf(funder)).filter((k) => k === "funding_cancelled")).toHaveLength(
    1,
  );
  // The reviewer was told when Check 1 was asked for, and again after the fix.
  expect((await kindsOf(reviewer)).filter((k) => k === "check_asked")).toHaveLength(2);

  await team.dispose();
});
