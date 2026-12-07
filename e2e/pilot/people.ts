/**
 * Shared set-up for the pilot journeys: the operator, a new school and its
 * people, each in its own signed-in context, and a repair ready to be funded.
 * Everything goes through the application's routes.
 */
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  expect,
  request as playwrightRequest,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";

export const SECRET = process.env.PILOT_CRON_SECRET;
/**
 * How the server pays for real repairs: `bank` (the default, as in production)
 * or `escrow_sandbox`, set the same as its BONAWORK_REAL_SCHOOL_MODE.
 */
export const BANK = (process.env.PILOT_PAYMENTS ?? "bank") === "bank";

type Envelope<T> = { data?: T; error?: { code: string; message: string } };

export async function data<T>(response: APIResponse, what: string): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as Envelope<T>;
  expect(
    response.ok(),
    `${what}: ${response.status()} ${body.error?.message ?? ""}`,
  ).toBeTruthy();
  return body.data as T;
}

export const status = async (response: APIResponse) => response.status();

const tokenOf = (url: string) => decodeURIComponent(url.split("/invite/")[1]);
const password = () => `pilot-${randomBytes(12).toString("base64url")}`;

/**
 * The first-operator route works once per database, and the journeys share
 * one database. The first journey makes the operator; the next ones sign in
 * as it. Its throwaway sign-in is kept in the temp folder, named after this
 * server's CRON_SECRET, and is worth nothing outside this local test run.
 */
const operatorFile = () =>
  join(
    tmpdir(),
    `bonawork-pilot-operator-${createHash("sha256")
      .update(SECRET ?? "")
      .digest("hex")
      .slice(0, 16)}.json`,
  );

export type Team = {
  run: string;
  anonymous: APIRequestContext;
  operator: APIRequestContext;
  admin: APIRequestContext;
  funder: APIRequestContext;
  otherFunder: APIRequestContext;
  contractor: APIRequestContext;
  reviewer: APIRequestContext;
  /** The reviewer's account id, for the operator to assign. */
  reviewerId: string;
  mail: (who: string) => string;
  school: { id: string; name: string };
  dispose: () => Promise<void>;
};

export async function makeTeam(origin: string): Promise<Team> {
  const run = `${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
  const mail = (who: string) => `${who}-${run}@pilot-journey.test`;
  const contexts: APIRequestContext[] = [];
  const fresh = async () => {
    const context = await playwrightRequest.newContext({ baseURL: origin });
    contexts.push(context);
    return context;
  };
  async function accept(url: string, name: string, email: string, pass = password()) {
    const context = await fresh();
    await data(
      await context.post(`/api/invites/${encodeURIComponent(tokenOf(url))}`, {
        data: { displayName: name, email, password: pass },
      }),
      `accept invite as ${name}`,
    );
    return context;
  }

  const anonymous = await fresh();
  let operator: APIRequestContext;
  const file = operatorFile();
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as {
      email: string;
      password: string;
    };
    operator = await fresh();
    await data(
      await operator.post("/api/auth/session", { data: saved }),
      "sign in as the operator made earlier in this run",
    );
  } else {
    const saved = { email: mail("operator"), password: password() };
    const first = await data<{ url: string }>(
      await anonymous.post("/api/operator/bootstrap", {
        headers: { "x-cron-secret": SECRET! },
        data: { email: saved.email },
      }),
      "bootstrap",
    );
    operator = await accept(first.url, "Olwethu Operator", saved.email, saved.password);
    writeFileSync(file, JSON.stringify(saved), { mode: 0o600 });
  }

  const school = await data<{ id: string; name: string }>(
    await operator.post("/api/operator/schools", {
      data: {
        name: `Pilot Primary ${run}`,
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
  const otherFunder = await accept(
    await invite("buyer"),
    "Second Funder",
    mail("funder2"),
  );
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
  // Journeys share a database, so names repeat: assign by the account's own id.
  const reviewerId = (
    await data<{ user: { id: string } }>(
      await reviewer.get("/api/auth/session"),
      "reviewer",
    )
  ).user.id;

  return {
    run,
    anonymous,
    operator,
    mail,
    school,
    admin,
    funder,
    otherFunder,
    contractor,
    reviewer,
    reviewerId,
    dispose: async () => {
      for (const context of contexts) await context.dispose();
    },
  };
}

export type Mine = {
  id: string;
  reference: string;
  stage: string;
  check: 1 | 2 | null;
  yourMove: boolean;
};

export const mine = async (who: APIRequestContext) =>
  data<Mine[]>(await who.get("/api/repairs/mine"), "my repairs");

/** The school opens a repair, names the contractor and confirms the prices. */
export async function openRepair(
  team: Team,
  days?: { check1Days: number; check2Days: number },
) {
  const opened = await data<{ reference: string }>(
    await team.admin.post("/api/reports", {
      multipart: {
        schoolId: team.school.id,
        category: "sanitation",
        title: "Blocked drain behind the Grade 4 block",
        description: "The drain overflows into the playground when it rains.",
        location: "Behind the Grade 4 block",
        anonymous: "false",
      },
    }),
    "open repair",
  );
  const repair = (await mine(team.admin)).find((r) => r.reference === opened.reference)!;
  const at = (path: string) => `/api/issues/${repair.id}${path}`;
  await data(
    await team.admin.post(at("/parties"), {
      data: { role: "contractor", email: team.mail("contractor") },
    }),
    "name contractor",
  );
  const budget = await data<{
    materialsCents: number;
    completionCents: number;
    check1Days: number;
    check2Days: number;
    pilot: { challengeSeconds: number; disputeSeconds: number } | null;
  }>(
    await team.admin.post(at("/budget"), {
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
        ...days,
      },
    }),
    "confirm prices",
  );
  return { repair, at, budget, reference: opened.reference };
}

/** A reviewer's finished checklist for one check of one repair. */
export const reviewOf = (reference: string, index: 0 | 1) => ({
  version: 1,
  caseRef: reference,
  stage: index === 0 ? "materials" : "completion",
  milestone: index === 0 ? "Materials on site" : "Work done",
  items: [
    {
      id: `check-${index + 1}-seen`,
      text:
        index === 0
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
export async function signCheck(
  reviewer: APIRequestContext,
  at: (path: string) => string,
  reference: string,
  index: 0 | 1,
) {
  const record = reviewOf(reference, index);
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

/** The address of a new key that is thrown away: a valid wallet nobody can use. */
export function randomWallet(): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const { x } = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" });
  let n = BigInt(`0x${Buffer.from(x!, "base64url").toString("hex")}`);
  let out = "";
  while (n > BigInt(0)) {
    out = alphabet[Number(n % BigInt(58))] + out;
    n /= BigInt(58);
  }
  return out;
}
