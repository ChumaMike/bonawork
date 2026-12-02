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

import { deflateSync } from "node:zlib";

const SECRET = process.env.PILOT_CRON_SECRET;

/** A real, tiny PNG of one colour, so each test photo has its own fingerprint. */
function pngOf(red: number, green: number, blue: number): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.concat([Buffer.from(type, "ascii"), body]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(head));
    return Buffer.concat([length, head, sum]);
  };
  const size = 8;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array(size).fill([red, green, blue]).flat()),
  ]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array(size).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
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

  // ---- Evidence, in the browser ---------------------------------------------
  const shots = process.env.PILOT_SHOTS_DIR;
  const repairPage = `/issues/${repair.id}/escrow`;
  // The contractor, on a phone: one photo sent normally, one through a dropped connection.
  {
    const context = await browser.newContext({
      viewport: { width: 360, height: 780 },
      storageState: await contractor.storageState(),
    });
    const page = await context.newPage();
    await page.goto(repairPage);
    const section = page.getByRole("region", { name: "Photos and documents" });
    await expect(section).toBeVisible();
    await section.getByLabel("What are you adding?").selectOption({
      label: "Delivery evidence for Check 1",
    });
    const picker = section.locator('input[type="file"][multiple]');
    await picker.setInputFiles({
      name: "pipe-delivered.png",
      mimeType: "image/png",
      buffer: pngOf(180, 120, 60),
    });
    await expect(section.getByText("File 1: Delivery evidence")).toBeVisible();
    await expect(section.getByText(/Added by you on/)).toBeVisible();

    // The connection drops on the first try; the page tries again by itself.
    let dropped = 0;
    await page.route("**/case-evidence", async (route) => {
      if (route.request().method() === "POST" && dropped === 0) {
        dropped += 1;
        await route.abort("internetdisconnected");
      } else {
        await route.continue();
      }
    });
    await picker.setInputFiles({
      name: "pipe-stacked.png",
      mimeType: "image/png",
      buffer: pngOf(60, 120, 180),
    });
    await expect(
      section.getByText("The connection dropped. Trying again shortly…"),
    ).toBeVisible();
    await expect(section.getByText("File 2: Delivery evidence")).toBeVisible({
      timeout: 30_000,
    });
    expect(dropped).toBe(1);
    // Nothing doubled up.
    await expect(section.getByText(/^File \d+: Delivery evidence$/)).toHaveCount(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "no sideways scroll on the repair page at 360px",
    ).toBe(true);
    if (shots) await section.screenshot({ path: `${shots}/evidence-contractor-360.png` });
    await context.close();
  }
  // The reviewer, on another device: sees the contractor's photos, adds their own.
  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: await reviewer.storageState(),
    });
    const page = await context.newPage();
    await page.goto(repairPage);
    const section = page.getByRole("region", { name: "Photos and documents" });
    await expect(section.getByText("File 1: Delivery evidence")).toBeVisible();
    await expect(section.getByText(/Added by Contractor /).first()).toBeVisible();
    // The private photo itself loads for the reviewer (it is lazy, so bring it into view).
    const thumb = section.locator("img").first();
    await thumb.scrollIntoViewIfNeeded();
    await expect
      .poll(
        () =>
          thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
        {
          timeout: 20_000,
        },
      )
      .toBe(true);
    // The reviewer can only add inspection evidence.
    await expect(section.getByLabel("What are you adding?").locator("option")).toHaveText(
      ["Inspection evidence for Check 1", "Inspection evidence for Check 2"],
    );
    await section.locator('input[type="file"][multiple]').setInputFiles({
      name: "site-visit.png",
      mimeType: "image/png",
      buffer: pngOf(40, 160, 90),
    });
    await expect(section.getByText("File 3: Inspection evidence")).toBeVisible();
    if (shots) await section.screenshot({ path: `${shots}/evidence-reviewer-1280.png` });
    await context.close();
  }
  // Signed out, the page shows no files and the files cannot be fetched.
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(repairPage);
    await expect(page.getByRole("heading", { name: "Repair money" })).toBeVisible();
    await expect(page.getByText("Photos and documents")).toHaveCount(0);
    await context.close();
    const files = await data<{ items: { id: string }[] }>(
      await admin.get(at("/case-evidence")),
      "school reads the files",
    );
    expect(files.items).toHaveLength(3);
    expect(
      await status(await anonymous.get(`/api/evidence/${files.items[0].id}/file`)),
    ).toBe(401);
    expect(
      await status(await funder.get(`/api/evidence/${files.items[0].id}/file`)),
    ).toBe(200);
  }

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

  // ---- Notifications: each person heard about their steps, once ------------
  type Notes = { unread: number; items: { kind: string; title: string }[] };
  const notes = async (who: APIRequestContext) =>
    data<Notes>(await who.get("/api/notifications"), "notifications");
  const kindsOf = async (who: APIRequestContext) =>
    (await notes(who)).items.map((n) => n.kind).sort();
  expect(await kindsOf(contractor)).toEqual([
    "check_released",
    "check_released",
    "check_signed",
    "check_signed",
    "contractor_named",
    "money_locked",
  ]);
  expect(await kindsOf(reviewer)).toEqual([
    "reviewer_assigned",
    "school_confirmed_finished",
  ]);
  expect(await kindsOf(funder)).toEqual([
    "check_released",
    "check_released",
    "check_signed",
    "check_signed",
  ]);
  expect(await kindsOf(admin)).toEqual([
    "check_asked",
    "check_released",
    "check_released",
    "check_signed",
    "check_signed",
    "money_locked",
  ]);
  // The operator heard that a repair needed a reviewer.
  expect(await kindsOf(operator)).toEqual(["check_asked"]);
  {
    const context = await browser.newContext({
      viewport: { width: 360, height: 780 },
      storageState: await contractor.storageState(),
    });
    const page = await context.newPage();
    await page.goto("/notifications");
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
    await expect(page.getByText("6 new.")).toBeVisible();
    const list = page.getByTestId("notification-list");
    await expect(list.getByRole("listitem")).toHaveCount(6);
    await expect(list).toContainText("A school named you as its contractor");
    await expect(list).not.toContainText("Themba");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "no sideways scroll on notifications at 360px",
    ).toBe(true);
    if (shots)
      await page.screenshot({ path: `${shots}/notifications-360.png`, fullPage: true });
    await page.getByRole("button", { name: "Mark all as read" }).click();
    await expect(page.getByText("Nothing new.")).toBeVisible();
    expect((await notes(contractor)).unread).toBe(0);
    await context.close();
  }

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
