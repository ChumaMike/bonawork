/** A backup restored into an empty database is the same database. */
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { makeBackup, openBackup, restoreBackup } from "../../../database/backup.mjs";
import { migrations } from "../../../database/migrations/bundle";
import { createTestWorld, type TestWorld } from "../test/harness";
import { applyMigrations, schema, type Db } from "./index";

const PASS = "a long test passphrase";
let world: TestWorld;
let file: Buffer;

beforeAll(async () => {
  world = await createTestWorld();
  const { $client } = world.ctx.db as unknown as { $client: PGlite };
  file = await makeBackup($client, PASS);
}, 120_000);
afterAll(() => world.close());

describe("database backup", () => {
  it("brings back every row, and new rows still get a fresh number", async () => {
    const to = new PGlite();
    const backup = openBackup(file, PASS);
    expect(backup.tables.find((t) => t.name === "case_events")!.count).toBeGreaterThan(0);
    await restoreBackup(to, backup, migrations);
    const again = openBackup(await makeBackup(to, PASS), PASS);
    // Compared one by one: a diff of every row at once takes minutes to print.
    const changed = again.tables.filter((t, i) => t.rows !== backup.tables[i].rows);
    expect(changed.map((t) => t.name)).toEqual([]);
    expect(again.tables).toHaveLength(backup.tables.length);
    const next = `SELECT nextval(pg_get_serial_sequence('ledger_jobs', 'position'))::int AS n, (SELECT coalesce(max(position), 0) FROM ledger_jobs) AS top`;
    const { rows } = await to.query<{ n: number; top: number }>(next);
    expect(rows[0].n).toBe(rows[0].top + 1);
    // The app starts on it and finds nothing left to apply.
    await applyMigrations(drizzle(to, { schema }) as unknown as Db);
    await expect(restoreBackup(to, backup, migrations)).rejects.toThrow("not empty");
    await to.close();
  }, 120_000);

  it("leaves nothing behind when a restore fails", async () => {
    const to = new PGlite();
    const backup = openBackup(file, PASS);
    backup.tables.find((t) => t.name === "users")!.count += 1;
    await expect(restoreBackup(to, backup, migrations)).rejects.toThrow("users");
    const { rows } = await to.query(
      "SELECT 1 FROM pg_tables WHERE schemaname = 'public'",
    );
    expect(rows).toHaveLength(0);
    await to.close();
  }, 120_000);

  it("is unreadable without the passphrase, or once altered", () => {
    expect(file.toString("latin1")).not.toContain("thandolwethu");
    expect(() => openBackup(file, "some other passphrase")).toThrow("Wrong passphrase");
    const altered = Buffer.from(file);
    altered[altered.length - 1] ^= 1;
    expect(() => openBackup(altered, PASS)).toThrow("damaged");
  });
});
