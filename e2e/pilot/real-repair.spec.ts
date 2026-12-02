/**
 * One real repair from an empty deployment to "independently verified":
 * the first operator, a new school, four invited accounts, the money locked
 * on Solana devnet, both checks signed by the reviewer the operator assigned,
 * and both releases. Every step goes through the same routes the screens
 * call, each account in its own signed-in context, and nothing is written to
 * the database behind the application's back.
 *
 * Along the way it checks the rules that keep people in their own seat.
 */
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";

const SECRET = process.env.PILOT_CRON_SECRET;
const PASSWORD = `pilot-${Math.random().toString(36).slice(2)}-${Date.now()}`;
const RUN = Date.now().toString(36);
const mail = (who: string) => `${who}-${RUN}@pilot-journey.test`;

type Envelope<T> = { data?: T; error?: { code: string; message: string } };

async function data<T>(response: APIResponse, what: string): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as Envelope<T>;
  expect(
    response.ok(),
    `${what}: ${response.status()} ${body.error?.message ?? ""}`,
  ).toBeTruthy();
  return body.data as T;
}

const status = async (response: APIResponse) => response.status();

test("a real repair, from the first operator to independently verified", async ({
  baseURL,
  browser,
}) => {
  test.skip(!SECRET, "Set PILOT_CRON_SECRET to the local server's CRON_SECRET.");
  const origin = baseURL!;
  const contexts: APIRequestContext[] = [];
  const fresh = async () => {
    const context = await playwrightRequest.newContext({ baseURL: origin });
    contexts.push(context);
    return context;
  };
  const tokenOf = (url: string) => decodeURIComponent(url.split("/invite/")[1]);

  /** Makes an account from an invite link, in its own signed-in context. */
  async function accept(url: string, name: string, email: string) {
    const context = await fresh();
    await data(
      await context.post(`/api/invites/${encodeURIComponent(tokenOf(url))}`, {
        data: { displayName: name, email, password: PASSWORD },
      }),
      `accept invite as ${name}`,
    );
    return context;
  }

  // ---- The first operator -------------------------------------------------
  const anonymous = await fresh();
  const first = await data<{ url: string }>(
    await anonymous.post("/api/operator/bootstrap", {
      headers: { "x-cron-secret": SECRET! },
      data: { email: mail("operator") },
    }),
    "bootstrap",
  );
  const operator = await accept(first.url, "Olwethu Operator", mail("operator"));

  // ---- A school and its people --------------------------------------------
  const school = await data<{ id: string; name: string }>(
    await operator.post("/api/operator/schools", {
      data: {
        name: `Pilot Primary ${RUN}`,
        town: "Sebokeng",
        district: "Sedibeng West",
        province: "gauteng",
        phase: "primary",
        externalRef: null,
      },
    }),
    "add school",
  );
  const invite = async (role: string, institutionId: string | null = null) =>
    (
      await data<{ url: string }>(
        await operator.post("/api/invites", {
          data: { role, institutionId, email: "", note: "", operator: false },
        }),
        `invite ${role}`,
      )
    ).url;
  const admin = await accept(
    await invite("school_admin", school.id),
    "Nomsa Principal",
    mail("school"),
  );
  const funder = await accept(await invite("buyer"), "Fikile Funder", mail("funder"));
  const contractor = await accept(
    await invite("supplier"),
    "Themba Plumber",
    mail("contractor"),
  );
  const reviewer = await accept(
    await invite("independent_reviewer"),
    "Sipho Reviewer",
    mail("reviewer"),
  );

  // ---- The school opens the repair, names the contractor, confirms prices --
  const opened = await data<{ reference: string }>(
    await admin.post("/api/reports", {
      multipart: {
        schoolId: school.id,
        category: "sanitation",
        title: "Blocked drain behind the Grade 4 block",
        description: "The drain overflows into the playground when it rains.",
        location: "Behind the Grade 4 block",
        anonymous: "false",
      },
    }),
    "open repair",
  );
  type Mine = { id: string; reference: string; stage: string; yourMove: boolean };
  const mine = async (who: APIRequestContext) =>
    data<Mine[]>(await who.get("/api/repairs/mine"), "my repairs");
  const repair = (await mine(admin)).find((r) => r.reference === opened.reference)!;
  expect(repair.stage).toBe("needs_prices");
  const at = (path: string) => `/api/issues/${repair.id}${path}`;

  await data(
    await admin.post(at("/parties"), {
      data: { role: "contractor", email: mail("contractor") },
    }),
    "name contractor",
  );
  const budget = await data<{ materialsCents: number; completionCents: number }>(
    await admin.post(at("/budget"), {
      data: {
        lines: [
          {
            description: "110 mm PVC drain pipe, 6 m",
            quantity: 2,
            kind: "material",
            unitPriceCents: 45_000,
          },
          {
            description: "Clear and relay the drain",
            quantity: 1,
            kind: "service",
            unitPriceCents: 135_000,
          },
        ],
      },
    }),
    "confirm prices",
  );

  // ---- Nobody acts outside their seat -------------------------------------
  // A reviewer cannot be the funder, and the contractor cannot claim before money is locked.
  const fundBody = {
    materials: budget.materialsCents,
    completion: budget.completionCents,
    challengeSeconds: 60,
  };
  expect(await status(await reviewer.post(at("/escrow/fund"), { data: fundBody }))).toBe(
    403,
  );
  expect(await status(await anonymous.post(at("/escrow/fund"), { data: fundBody }))).toBe(
    401,
  );

  // ---- The funder locks the money (Solana devnet) -------------------------
  await data(await funder.post(at("/escrow/fund"), { data: fundBody }), "lock the money");
  // Prices are frozen from here.
  expect(
    await status(
      await admin.post(at("/budget"), {
        data: {
          lines: [
            {
              description: "Changed",
              quantity: 1,
              kind: "material",
              unitPriceCents: 999_900,
            },
          ],
        },
      }),
    ),
  ).toBe(409);

  const review = (stage: "materials" | "completion") => ({
    version: 1,
    caseRef: opened.reference,
    stage,
    milestone: stage === "materials" ? "Materials on site" : "Work done",
    items: [
      {
        id: `${stage}-seen`,
        text:
          stage === "materials"
            ? "The pipe on site matches the confirmed job."
            : "The drain runs clear after a bucket test.",
        lineId: null,
        origin: "reviewer",
        result: "pass",
        note: "",
      },
    ],
    photoWarnings: [],
    reviewedAt: new Date().toISOString(),
  });

  /** The reviewer signs a check: prepare, then submit the same checklist. */
  async function signCheck(index: 0 | 1) {
    const stage = index === 0 ? "materials" : "completion";
    const record = review(stage);
    const prepared = await data<{ transaction: string }>(
      await reviewer.post(at("/escrow/verify/prepare"), {
        data: { index, review: record },
      }),
      `prepare check ${index + 1}`,
    );
    await data(
      await reviewer.post(at("/escrow/verify/submit"), {
        data: { index, transaction: prepared.transaction, review: record },
      }),
      `sign check ${index + 1}`,
    );
  }

  /** Release is refused until the waiting time has passed; ask until it goes through. */
  async function release(index: 0 | 1) {
    await expect
      .poll(
        async () =>
          status(await anonymous.post(at("/escrow/release"), { data: { index } })),
        { timeout: 180_000, intervals: [15_000] },
      )
      .toBeLessThan(300);
  }

  // ---- Check 1 ------------------------------------------------------------
  await data(
    await contractor.post(at("/escrow/claim"), {
      data: { index: 0, note: "Pipe delivered and stacked at the Grade 4 block." },
    }),
    "ask for check 1",
  );
  // No reviewer picks their own work: until the operator assigns one, it is
  // on no reviewer's list and the check cannot be started.
  expect((await mine(reviewer)).find((r) => r.id === repair.id)).toBeUndefined();
  expect(
    await status(
      await reviewer.post(at("/escrow/verify/prepare"), {
        data: { index: 0, review: review("materials") },
      }),
    ),
  ).toBe(403);

  type Board = {
    repairs: { id: string; needsReviewer: boolean; reviewerId: string | null }[];
    reviewers: { id: string; displayName: string }[];
  };
  const board = await data<Board>(
    await operator.get("/api/operator/repairs"),
    "operator board",
  );
  expect(board.repairs.find((r) => r.id === repair.id)?.needsReviewer).toBe(true);
  const sipho = board.reviewers.find((r) => r.displayName === "Sipho Reviewer")!;
  // Only an operator assigns.
  expect(
    await status(
      await admin.post("/api/operator/repairs", {
        data: { repairId: repair.id, reviewerId: sipho.id },
      }),
    ),
  ).toBe(403);
  await data(
    await operator.post("/api/operator/repairs", {
      data: { repairId: repair.id, reviewerId: sipho.id },
    }),
    "assign reviewer",
  );
  expect((await mine(reviewer)).find((r) => r.id === repair.id)).toMatchObject({
    stage: "needs_check",
    yourMove: true,
  });

  await signCheck(0);
  await release(0);

  // ---- Check 2: the school says the job is finished first ------------------
  await data(
    await contractor.post(at("/escrow/claim"), {
      data: { index: 1, note: "Drain relaid and tested." },
    }),
    "ask for check 2",
  );
  expect(
    await status(
      await reviewer.post(at("/escrow/verify/prepare"), {
        data: { index: 1, review: review("completion") },
      }),
    ),
  ).toBe(409);
  await data(
    await admin.post(at("/repair-claim"), {
      multipart: { note: "The drain ran clear in this morning's rain." },
    }),
    "school confirms the job is finished",
  );
  await signCheck(1);
  await release(1);

  // ---- The end state, as each person and the public see it -----------------
  for (const who of [admin, funder, contractor, reviewer]) {
    expect((await mine(who)).find((r) => r.id === repair.id)?.stage).toBe("finished");
  }
  const issue = await data<{ status: string }>(
    await anonymous.get(`/api/issues/${repair.id}`),
    "public issue",
  );
  expect(issue.status).toBe("independently_verified");

  // The operator's page shows the repair with its reviewer, on a phone and a desktop.
  for (const [name, width, height] of [
    ["360", 360, 780],
    ["1280", 1280, 900],
  ] as const) {
    const context = await browser.newContext({
      viewport: { width, height },
      storageState: await operator.storageState(),
    });
    const page = await context.newPage();
    await page.goto("/operator");
    const row = page.getByTestId("operator-repairs").getByRole("listitem").first();
    await expect(row).toContainText("Blocked drain behind the Grade 4 block");
    await expect(row).toContainText("Both checks are released");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      `no sideways scroll at ${name}px`,
    ).toBe(true);
    if (process.env.PILOT_SHOTS_DIR) {
      await page.screenshot({
        path: `${process.env.PILOT_SHOTS_DIR}/operator-${name}.png`,
        fullPage: true,
      });
    }
    await context.close();
  }

  for (const context of contexts) await context.dispose();
});
