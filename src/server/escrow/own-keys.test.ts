/** People signing with their own keys, and the check behind the match key. */
import { randomUUID } from "node:crypto";
import {
  createNoopSigner,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  partiallySignTransaction,
  signBytes,
  type Address,
  type KeyPairSigner,
} from "@solana/kit";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import * as ownRoute from "@/app/api/issues/[id]/escrow/own/route";
import { generateKeypairBytes, signerFromBytes } from "@/server/solana";
import { buildTransaction, type BonaRpc } from "@/server/solana/rpc";
import { BONAWORK_PROGRAM_ADDRESS } from "@/solana";

import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { sessionFor } from "../auth/session";
import { schema } from "../db";
import { addCaseEvidence } from "../evidence/case-evidence";
import { checkUploads } from "../evidence/validate";
import { addSchool } from "../operator/schools";
import { requireReport } from "../reports/common";
import { createReport } from "../reports/create";
import {
  createTestWorld,
  jsonRequest,
  params,
  png,
  type TestWorld,
} from "../test/harness";
import { confirmRepairBudget } from "./budget";
import type { EscrowDeps } from "./cases";
import { requireAgreedAmounts, requireMatch } from "./match";
import { finishLink, ownAddresses, ownKeysOn, startLink } from "./own-keys";
import { prepareOwnStep, submitOwnStep } from "./own-steps";
import { assignContractor, assignReviewer } from "./parties";

let world: TestWorld;
let operator: AccountActor;
let school: AccountActor;
let contractor: AccountActor;
let reviewer: AccountActor;
let funder: AccountActor;
let reportId: string;
const keys = new Map<string, KeyPairSigner>();
const amounts = { trancheAmounts: ["300000", "450000"] as [string, string] };

async function account(
  role: "school_admin" | "supplier" | "buyer" | "independent_reviewer",
  institutionId: string | null = null,
) {
  const { token } = await createInvite(world.ctx.db, {
    actor: operator,
    invite: { role, institutionId },
  });
  const user = await acceptInvite(world.ctx.db, {
    token,
    displayName: role,
    email: `${role}@own.test`,
    password: "a-long-enough-password",
  });
  return sessionFor(user).actor;
}

beforeAll(async () => {
  world = await createTestWorld();
  const { db } = world.ctx;
  const { token } = await createInvite(db, {
    actor: null,
    invite: { role: "district_official", operator: true },
  });
  operator = sessionFor(
    await acceptInvite(db, {
      token,
      displayName: "Operator",
      email: "operator@own.test",
      password: "a-long-enough-password",
    }),
  ).actor;
  const place = await addSchool(db, {
    actor: operator,
    school: {
      name: "Own Key Primary",
      town: "Sebokeng",
      district: "Sedibeng West",
      province: "gauteng",
      phase: "primary",
    },
  });
  school = await account("school_admin", place.id);
  contractor = await account("supplier");
  reviewer = await account("independent_reviewer");
  funder = await account("buyer");
  const report = await createReport(
    { db, ledger: world.ctx.ledger, store: world.ctx.store },
    {
      actor: school,
      institutionIdOrSlug: place.id,
      category: "water",
      title: "Leaking tank",
      description: "The tank leaks at the base.",
      location: "Behind the hall",
      anonymous: false,
      uploads: [],
    },
  );
  reportId = report.id;
  await assignContractor(db, {
    reportIdOrReference: reportId,
    email: "supplier@own.test",
    actor: school,
  });
  await confirmRepairBudget(db, {
    reportIdOrReference: reportId,
    actor: school,
    lines: [
      { description: "Pipe", quantity: 1, kind: "material", unitPriceCents: 300_000 },
      { description: "Labour", quantity: 1, kind: "service", unitPriceCents: 450_000 },
    ],
  });
  await assignReviewer(db, {
    reportIdOrReference: reportId,
    reviewerId: reviewer.id,
    actor: operator,
  });
}, 120_000);
afterAll(() => world.close());
afterEach(() => vi.unstubAllEnvs());

async function link(actor: AccountActor, signer?: KeyPairSigner) {
  const key = signer ?? (await signerFromBytes(generateKeypairBytes()));
  const { message, expires } = startLink(world.ctx.secret, actor.id, key.address);
  const signature = getBase58Decoder().decode(
    await signBytes(key.keyPair.privateKey, new TextEncoder().encode(message)),
  );
  await finishLink(world.ctx.db, world.ctx.secret, {
    userId: actor.id,
    wallet: key.address,
    expires,
    signature,
  });
  keys.set(actor.id, key);
  return { key, expires, signature };
}

describe("the match check", () => {
  it("refuses amounts the school did not confirm, and a claim with no proof", async () => {
    const { db } = world.ctx;
    const report = await requireReport(db, reportId);
    await expect(requireAgreedAmounts(db, reportId, ["1", "450000"])).rejects.toThrow(
      /not the prices/,
    );
    await expect(requireMatch(db, report, amounts, 0)).rejects.toThrow(
      /photo or document/,
    );
    await addCaseEvidence(
      { db, store: world.ctx.store },
      {
        reportIdOrReference: reportId,
        actor: contractor,
        document: "delivery",
        milestone: 0,
        uploads: await checkUploads([png("delivered")]),
      },
    );
    expect(await requireMatch(db, report, amounts, 0)).toMatch(/^[0-9a-f]{64}$/);
    await expect(requireMatch(db, report, amounts, 1)).rejects.toThrow(/Check 2/);
  });
});

describe("own keys", () => {
  it("are off by default, and cannot be switched on in production", async () => {
    expect(ownKeysOn({})).toBe(false);
    expect(ownKeysOn({ BONAWORK_OWN_KEYS: "true" })).toBe(true);
    expect(ownKeysOn({ BONAWORK_OWN_KEYS: "true", VERCEL_ENV: "production" })).toBe(
      false,
    );
    const response = await ownRoute.POST(
      jsonRequest("POST", `/api/issues/${reportId}/escrow/own`, { action: "link" }),
      params({ id: reportId }),
    );
    expect(response.status).toBe(404);
  });

  it("are linked only by the person who holds the key, and one key is one person", async () => {
    vi.stubEnv("BONAWORK_OWN_KEYS", "true");
    const { db, secret } = world.ctx;
    const { key, expires, signature } = await link(contractor);
    // Someone else's signature cannot be reused for another account.
    await expect(
      finishLink(db, secret, {
        userId: funder.id,
        wallet: key.address,
        expires,
        signature,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(link(funder, key)).rejects.toMatchObject({ code: "conflict" });
    await expect(link(contractor)).rejects.toMatchObject({ code: "conflict" });
    keys.set(contractor.id, key);
    await expect(ownAddresses(db, reportId, funder.id)).rejects.toThrow(
      /funder, school, reviewer/,
    );
    for (const actor of [funder, school, reviewer]) await link(actor);
    const all = await ownAddresses(db, reportId, funder.id);
    expect(new Set(Object.values(all)).size).toBe(4);
  });

  it("sign only the exact step the server built, for the right person", async () => {
    vi.stubEnv("BONAWORK_OWN_KEYS", "true");
    const { db, secret } = world.ctx;
    const all = await ownAddresses(db, reportId, funder.id);
    const at = new Date().toISOString();
    const program = BONAWORK_PROGRAM_ADDRESS;
    await db.insert(schema.escrowCases).values({
      id: randomUUID(),
      reportId,
      escrowAddress: program,
      vaultAddress: program,
      caseHash: "c",
      termsHash: "t",
      funderAddress: all.funder,
      funderKind: "wallet",
      contractorAddress: all.contractor,
      schoolAddress: all.school,
      reviewerAddress: all.reviewer,
      layout: 2,
      ...amounts,
      challengeSeconds: 60,
      createdAt: at,
      updatedAt: at,
    });
    const feepayer = await signerFromBytes(generateKeypairBytes());
    const rpc = {
      getLatestBlockhash: () => ({
        send: async () => ({
          value: { blockhash: program, lastValidBlockHeight: BigInt(100) },
        }),
      }),
    } as unknown as BonaRpc;
    const tranche = {
      address: feepayer.address,
      account: {
        revision: 0,
        evidenceHash: new Uint8Array(32),
        matchHash: new Uint8Array(32),
      },
    };
    const submitForPerson = vi.fn(async () => ({ signature: "sig", explorerUrl: "url" }));
    const deps = {
      db,
      service: {
        getCaseOnChain: async () => ({
          escrow: program,
          account: {
            ...all,
            matchAuthority: createNoopSigner(program as Address).address,
          },
          tranches: [tranche, tranche],
        }),
        buildForPerson: async (ix: never) => {
          const built = await buildTransaction(rpc, feepayer.address, [ix]);
          return {
            transaction: getBase64EncodedWireTransaction(built.transaction),
            lastValidBlockHeight: "100",
          };
        },
        submitForPerson,
      },
    } as unknown as EscrowDeps;
    const claim = (note: string, actor = contractor) => ({
      reportIdOrReference: reportId,
      actor,
      step: { step: "claim" as const, index: 0 as const, note },
    });
    for (const actor of [funder, school, reviewer, operator]) {
      await expect(prepareOwnStep(deps, secret, claim("x", actor))).rejects.toMatchObject(
        {
          code: "forbidden",
        },
      );
    }
    const first = await prepareOwnStep(deps, secret, claim("Pipes are here"));
    const other = await prepareOwnStep(deps, secret, claim("Something else"));
    const signed = {
      ...first,
      transaction: getBase64EncodedWireTransaction(
        await partiallySignTransaction(
          [keys.get(contractor.id)!.keyPair],
          getTransactionDecoder().decode(getBase64Encoder().encode(first.transaction)),
        ),
      ),
    };
    // Another transaction, another step, another expiry or rubbish is refused.
    for (const [note, bad] of [
      ["Pipes are here", { ...signed, transaction: other.transaction }],
      ["Changed words", signed],
      ["Pipes are here", { ...signed, lastValidBlockHeight: "999" }],
      ["Pipes are here", { ...signed, transaction: "AAAA" }],
    ] as const) {
      await expect(
        submitOwnStep(deps, secret, { ...claim(note), signed: bad }),
      ).rejects.toThrow();
    }
    expect(submitForPerson).not.toHaveBeenCalled();
    await submitOwnStep(deps, secret, { ...claim("Pipes are here"), signed });
    expect(submitForPerson).toHaveBeenCalledWith(
      expect.objectContaining({ person: all.contractor, withMatch: true }),
    );
  });
});
