/**
 * Backs up the whole database to one encrypted file, and restores it into an
 * empty database. Plain Node: `pg_dump` is not needed. Steps: docs/RUNBOOK.md.
 *
 *   node --env-file=.env.backup database/backup.mts backup [file]
 *   node --env-file=.env.backup database/backup.mts check <file>
 *   node --env-file=.env.backup database/backup.mts restore <file>
 *
 * Reads DATABASE_URL (backup), RESTORE_DATABASE_URL (restore),
 * BACKUP_PASSPHRASE and DATABASE_CA_FILE (Supabase's certificate). Photos and documents are not in the database, so they
 * are not in the file.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

/** What `pg.Client` and PGlite have in common. */
export interface Client {
  query(text: string, values?: string[]): Promise<{ rows: unknown[] }>;
}
type Migration = { tag: string; statements: string[] };

type Backup = {
  madeAt: string;
  /** Tags of the migrations the database had. */
  migrations: string[];
  /** Each table's rows as JSON text made by Postgres, so big numbers stay exact. */
  tables: { name: string; count: number; rows: string }[];
};

const MAGIC = Buffer.from("BONABACKUP1\n");
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

async function rows<T>(client: Client, text: string, values?: string[]): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

const tableNames = async (client: Client) =>
  (
    await rows<{ name: string }>(
      client,
      `SELECT tablename::text AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`,
    )
  ).map((row) => row.name);

async function inTransaction<T>(client: Client, begin: string, work: () => Promise<T>) {
  await client.query(begin);
  try {
    const result = await work();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

// --------------------------------------------------------------- encryption

function keyFrom(passphrase: string, salt: Buffer): Buffer {
  if (passphrase.length < 16) {
    throw new Error("BACKUP_PASSPHRASE must be at least 16 characters.");
  }
  return scryptSync(passphrase, salt, 32);
}

function encrypt(text: string, passphrase: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(passphrase, salt), iv);
  const body = Buffer.concat([cipher.update(gzipSync(text)), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function openBackup(file: Buffer, passphrase: string): Backup {
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error("This is not a BonaWork backup file.");
  }
  const raw = file.subarray(MAGIC.length);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    keyFrom(passphrase, raw.subarray(0, 16)),
    raw.subarray(16, 28),
  );
  decipher.setAuthTag(raw.subarray(28, 44));
  let zipped: Buffer;
  try {
    zipped = Buffer.concat([decipher.update(raw.subarray(44)), decipher.final()]);
  } catch {
    throw new Error("Wrong passphrase, or the file is damaged.");
  }
  return JSON.parse(gunzipSync(zipped).toString("utf8")) as Backup;
}

// ------------------------------------------------------- backup and restore

/** Every public table, as it was at one moment. Only reads. */
export async function makeBackup(client: Client, passphrase: string): Promise<Buffer> {
  const backup = await inTransaction(
    client,
    "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    async (): Promise<Backup> => {
      const tables: Backup["tables"] = [];
      for (const name of await tableNames(client)) {
        const [data] = await rows<{ count: number; rows: string }>(
          client,
          `SELECT count(*)::int AS count, coalesce(json_agg(t), '[]')::text AS rows FROM public.${quote(name)} t`,
        );
        tables.push({ name, ...data });
      }
      const applied = await rows<{ tag: string }>(
        client,
        `SELECT tag FROM public.bona_migrations`,
      );
      return {
        madeAt: new Date().toISOString(),
        migrations: applied.map((row) => row.tag),
        tables,
      };
    },
  );
  return encrypt(JSON.stringify(backup), passphrase);
}

/** Tables with the ones they point at first. */
async function inKeyOrder(client: Client, names: string[]): Promise<string[]> {
  const links = await rows<{ child: string; parent: string }>(
    client,
    `SELECT c.relname::text AS child, p.relname::text AS parent
     FROM pg_constraint k
     JOIN pg_class c ON c.oid = k.conrelid
     JOIN pg_class p ON p.oid = k.confrelid
     WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace AND c.oid <> p.oid`,
  );
  const ordered: string[] = [];
  let left = names;
  while (left.length > 0) {
    const ready = left.filter(
      (name) => !links.some((link) => link.child === name && left.includes(link.parent)),
    );
    if (ready.length === 0) throw new Error(`Tables point at each other: ${left}`);
    ordered.push(...ready);
    left = left.filter((name) => !ready.includes(name));
  }
  return ordered;
}

/**
 * Restores into an empty database, all or nothing. The tables are rebuilt from
 * the migrations the backup had; the app applies newer ones when it starts.
 */
export async function restoreBackup(
  client: Client,
  backup: Backup,
  known: Migration[],
): Promise<void> {
  if ((await tableNames(client)).length > 0) {
    throw new Error("The database is not empty. Restore only into a new one.");
  }
  const missing = backup.migrations.filter((tag) => !known.some((m) => m.tag === tag));
  if (missing.length > 0) {
    throw new Error(`This copy of the code is older than the backup: ${missing}`);
  }
  await inTransaction(client, "BEGIN", async () => {
    await client.query(
      `CREATE TABLE public.bona_migrations (tag text PRIMARY KEY, hash text NOT NULL, applied_at text NOT NULL)`,
    );
    for (const migration of known) {
      if (!backup.migrations.includes(migration.tag)) continue;
      for (const statement of migration.statements) {
        if (statement.trim()) await client.query(statement);
      }
    }
    const made = await tableNames(client);
    const saved = backup.tables.map((table) => table.name);
    const unknown = saved.filter((name) => !made.includes(name));
    if (unknown.length > 0) throw new Error(`No migration makes: ${unknown}`);

    for (const name of await inKeyOrder(client, saved)) {
      const table = backup.tables.find((t) => t.name === name)!;
      const target = `public.${quote(name)}`;
      // One statement per table, so rows may point at each other.
      await client.query(
        `INSERT INTO ${target} SELECT * FROM json_populate_recordset(NULL::${target}, $1::json)`,
        [table.rows],
      );
      const [{ count }] = await rows<{ count: number }>(
        client,
        `SELECT count(*)::int AS count FROM ${target}`,
      );
      if (count !== table.count) {
        throw new Error(`${name}: expected ${table.count} rows, found ${count}`);
      }
    }
    // Counters carry on after the highest number in use.
    const counters = await rows<{ tbl: string; col: string }>(
      client,
      `SELECT table_name::text AS tbl, column_name::text AS col FROM information_schema.columns
       WHERE table_schema = 'public' AND column_default LIKE 'nextval(%'`,
    );
    for (const { tbl, col } of counters) {
      await client.query(
        `SELECT setval(pg_get_serial_sequence($1, $2), coalesce(max(${quote(col)}), 0) + 1, false) FROM public.${quote(tbl)}`,
        [`public.${quote(tbl)}`, col],
      );
    }
  });
}

// ------------------------------------------------------------- command line

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} first.`);
  return value;
}

async function connected<T>(url: string, work: (client: Client) => Promise<T>) {
  const { default: pg } = await import("pg");
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const ca = process.env.DATABASE_CA_FILE;
  const client = new pg.Client({
    connectionString: url,
    // The server must prove who it is: this runs over home and office networks.
    ssl: local ? undefined : ca ? { ca: readFileSync(ca, "utf8") } : true,
  });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function main([command, path]: string[]) {
  const passphrase = setting("BACKUP_PASSPHRASE");
  const summary = (backup: Backup) => {
    const total = backup.tables.reduce((sum, table) => sum + table.count, 0);
    return `${backup.tables.length} tables, ${total} rows, made ${backup.madeAt}`;
  };
  if (command === "backup") {
    const name = `bonawork-${new Date().toISOString().replace(/[:.]/g, "-")}.backup`;
    // Outside the project, so it is never committed.
    const file = resolve(path ?? join(homedir(), "bonawork-backups", name));
    const bytes = await connected(setting("DATABASE_URL"), (c) =>
      makeBackup(c, passphrase),
    );
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
    console.log(`Saved ${file}: ${summary(openBackup(readFileSync(file), passphrase))}`);
  } else if ((command === "check" || command === "restore") && path) {
    const backup = openBackup(readFileSync(path), passphrase);
    if (command === "restore") {
      const bundle = new URL("./migrations/bundle.ts", import.meta.url).href;
      const { migrations } = (await import(bundle)) as { migrations: Migration[] };
      await connected(setting("RESTORE_DATABASE_URL"), (c) =>
        restoreBackup(c, backup, migrations),
      );
    }
    console.log(`${command === "check" ? "Readable" : "Restored"}: ${summary(backup)}`);
  } else {
    throw new Error("Use: backup [file], check <file> or restore <file>.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    // Only the short message: the details of a database error can quote a row.
    console.error(error instanceof Error ? error.message : "Failed.");
    process.exitCode = 1;
  });
}
