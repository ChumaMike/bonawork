/** A pretend rand partner that can also fail, delay, repeat and send the wrong amount. */
import { createHash, randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { z } from "zod";

import { schema, type Db } from "../../db";
import {
  BadWebhookError,
  checkWebhook,
  signWebhook,
  type Ask,
  type Operation,
  type ProviderKind,
  type RandProvider,
  type Webhook,
} from "./provider";

export type Behaviour = "ok" | "fail" | "delay" | "repeat" | "wrong_amount";

const Body = z.object({ id: z.string().min(1).max(80), key: z.uuid() });

export type SandboxProvider = RandProvider & {
  /** The webhooks the partner sends for an operation: the same one twice when it repeats. */
  webhooksFor(operation: Pick<Operation, "key" | "kind">): Webhook[];
};

export function createSandboxProvider(
  db: Db,
  options: {
    secret: string;
    now?: () => number;
    feeCents?: number;
    delayMs?: number;
    behave?: (kind: ProviderKind) => Behaviour;
  },
): SandboxProvider {
  const now = options.now ?? Date.now;
  const behave = options.behave ?? (() => "ok" as const);
  const fee = options.feeCents ?? 0;

  const read = (row: typeof schema.randSandbox.$inferSelect): Operation => ({
    key: row.key,
    externalId: row.externalId,
    kind: row.kind,
    state: now() < Date.parse(row.readyAt) ? "pending" : row.fails ? "failed" : "done",
    actualCents: row.actualCents,
    feeCents: row.feeCents,
  });

  async function status(key: string): Promise<Operation | null> {
    const [row] = await db
      .select()
      .from(schema.randSandbox)
      .where(eq(schema.randSandbox.key, key))
      .limit(1);
    return row ? read(row) : null;
  }

  async function open(kind: ProviderKind, ask: Ask): Promise<Operation> {
    const how = behave(kind);
    await db
      .insert(schema.randSandbox)
      .values({
        key: ask.key,
        externalId: `sandbox_${randomUUID()}`,
        kind,
        askedCents: ask.amountCents,
        actualCents: how === "wrong_amount" ? ask.amountCents - 100 : ask.amountCents,
        feeCents: fee,
        fails: how === "fail",
        readyAt: new Date(
          now() + (how === "delay" ? (options.delayMs ?? 3_600_000) : 0),
        ).toISOString(),
      })
      // The same key again is the same operation.
      .onConflictDoNothing();
    const made = await status(ask.key);
    if (!made) throw new Error("The sandbox partner lost an operation.");
    return made;
  }

  return {
    name: "sandbox",
    mode: "test",
    quote: async (kind, amountCents) => ({
      kind,
      amountCents,
      feeCents: fee,
      expiresAt: new Date(now() + 60_000).toISOString(),
    }),
    deposit: (ask) => open("deposit", ask),
    convert: (ask) => open(ask.to === "token" ? "to_token" : "to_rand", ask),
    payout: (ask) => open("payout", ask),
    status,
    list: async () => (await db.select().from(schema.randSandbox)).map(read),
    readWebhook(hook, at = now()) {
      checkWebhook(options.secret, hook, at);
      try {
        return Body.parse(JSON.parse(hook.body));
      } catch {
        throw new BadWebhookError("the body is not what was expected");
      }
    },
    webhooksFor({ key, kind }) {
      const id = createHash("sha256").update(key).digest("hex").slice(0, 32);
      const body = JSON.stringify({ id, key });
      const hook = { body, signature: signWebhook(options.secret, body, now()) };
      return behave(kind) === "repeat" ? [hook, hook] : [hook];
    },
  };
}
