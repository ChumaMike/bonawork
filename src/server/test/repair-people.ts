/** Real accounts and one real repair, for tests that need the whole cast. */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";

import type { EscrowTxRecord } from "../../../database/schema";
import { acceptInvite, createInvite, type AccountActor } from "../auth/accounts";
import { createSessionToken, sessionFor } from "../auth/session";
import { schema } from "../db";
import { assignContractor } from "../escrow/parties";
import { addSchool } from "../operator/schools";
import { createReport } from "../reports/create";
import type { TestWorld } from "./harness";

export async function repairPeople(world: TestWorld, domain: string) {
  const { db, ledger, store, secret } = world.ctx;
  const emailOf = (name: string) =>
    `${name.toLowerCase().replace(/\W+/g, ".")}@${domain}.test`;
  const join = async (token: string, name: string): Promise<AccountActor> =>
    sessionFor(
      await acceptInvite(db, {
        token,
        displayName: name,
        email: emailOf(name),
        password: "a-long-enough-password",
      }),
    ).actor;
  const operator = await join(
    (
      await createInvite(db, {
        actor: null,
        invite: { role: "district_official", operator: true },
      })
    ).token,
    "Olwethu Operator",
  );
  const account = async (
    role: Parameters<typeof createInvite>[1]["invite"]["role"],
    name: string,
    institutionId: string | null = null,
  ) =>
    join(
      (await createInvite(db, { actor: operator, invite: { role, institutionId } }))
        .token,
      name,
    );
  const newSchool = (name: string) =>
    addSchool(db, {
      actor: operator,
      school: {
        name,
        town: "Sebokeng",
        district: "Sedibeng West",
        province: "gauteng",
        phase: "primary",
      },
    });
  const place = await newSchool("Sizwe Primary School");
  const school = await account("school_admin", "Nomsa Principal", place.id);
  const contractor = await account("supplier", "Themba Plumber");

  return {
    operator,
    school,
    contractor,
    schoolId: place.id,
    account,
    newSchool,
    emailOf,
    cookie: (actor: AccountActor) => ({
      cookie: `bona_session=${createSessionToken(actor.id, secret)}`,
    }),
    /** A repair at the school, with the contractor named unless told not to. */
    async repair(title: string, named = true): Promise<string> {
      const report = await createReport(
        { db, ledger, store },
        {
          actor: school,
          institutionIdOrSlug: place.id,
          category: "sanitation",
          title,
          description: "Private words about Lerato in Grade 3.",
          location: "Grade 3 block",
          anonymous: false,
          uploads: [],
        },
      );
      if (named) {
        await assignContractor(db, {
          reportIdOrReference: report.id,
          email: emailOf("Themba Plumber"),
          actor: school,
        });
      }
      return report.id;
    },
    async price(reportId: string) {
      await db.insert(schema.repairBudgets).values({
        reportId,
        totalCents: 500_000,
        materialsCents: 200_000,
        completionCents: 300_000,
        lines: [],
        confirmedBy: school.id,
        confirmedAt: new Date().toISOString(),
      });
    },
    /** An escrow row with these steps already sent; nothing touches Solana. */
    async steps(
      reportId: string,
      steps: [EscrowTxRecord["step"], (0 | 1)?, string?][],
    ) {
      const now = new Date().toISOString();
      const transactions = steps.map(([step, index, at], i) => ({
        step,
        index,
        signature: `sig-${i}-${step}`,
        at: at ?? now,
      }));
      const [row] = await db
        .select()
        .from(schema.escrowCases)
        .where(eq(schema.escrowCases.reportId, reportId));
      if (row) {
        await db
          .update(schema.escrowCases)
          .set({ transactions })
          .where(eq(schema.escrowCases.id, row.id));
        return;
      }
      await db.insert(schema.escrowCases).values({
        id: randomUUID(),
        reportId,
        escrowAddress: `escrow-${randomUUID()}`,
        vaultAddress: "vault",
        caseHash: "00",
        termsHash: "00",
        funderAddress: "funder",
        funderKind: "wallet",
        contractorAddress: "contractor",
        schoolAddress: "school",
        reviewerAddress: "reviewer",
        trancheAmounts: ["200000", "300000"],
        challengeSeconds: 60,
        transactions,
        createdAt: now,
        updatedAt: now,
      });
    },
  };
}

export type RepairPeople = Awaited<ReturnType<typeof repairPeople>>;
