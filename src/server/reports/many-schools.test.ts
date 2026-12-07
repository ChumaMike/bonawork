/** 25,000 made-up schools: import, search, paging and the public feed. */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as issuesRoute from "@/app/api/issues/route";
import * as joinRoute from "@/app/api/schools/[schoolId]/participation/route";
import * as importRoute from "@/app/api/schools/import/route";
import * as schoolsRoute from "@/app/api/schools/route";
import { schoolsFromCsv, toCsv, type SchoolRow } from "@/features/schools/csv";
import { PROVINCES } from "@/shared";
import { acceptInvite, createInvite } from "../auth/accounts";
import { createSessionToken } from "../auth/session";
import { schema } from "../db";
import {
  body,
  createTestWorld,
  jsonRequest,
  params,
  type TestWorld,
} from "../test/harness";
import type { ImportResult } from "./school-import";

const COUNT = 25_000;
const FIRST = "school-700000001";
let world: TestWorld;
let operator: Record<string, string>;
let funder: Record<string, string>;
let rows: SchoolRow[];

async function account(role: "district_official" | "buyer", isOperator: boolean) {
  const { token } = await createInvite(world.ctx.db, {
    actor: null,
    invite: { role, operator: isOperator },
  });
  const user = await acceptInvite(world.ctx.db, {
    token,
    displayName: role,
    email: `${role}@many.test`,
    password: "a-long-enough-password",
  });
  return { cookie: `bona_session=${createSessionToken(user.id, world.ctx.secret)}` };
}

const send = (part: SchoolRow[], apply: boolean, headers = operator) =>
  importRoute.POST(
    jsonRequest("POST", "/api/schools/import", { rows: part, apply }, headers),
  );

async function sendAll(apply: boolean) {
  let added = 0;
  let listed = 0;
  for (let i = 0; i < rows.length; i += 2_500) {
    const result = await body<ImportResult>(await send(rows.slice(i, i + 2_500), apply));
    added += result.added;
    listed += result.listed;
  }
  return { added, listed };
}

async function realSchools() {
  const [row] = await world.ctx.db
    .select({ n: sql<number>`count(*)` })
    .from(schema.institutions)
    .where(eq(schema.institutions.sample, false));
  return Number(row.n);
}

const search = (query: string) =>
  schoolsRoute.GET(jsonRequest("GET", `/api/schools?${query}`));
const join = (headers: Record<string, string>) =>
  joinRoute.POST(
    jsonRequest("POST", `/api/schools/${FIRST}/participation`, {}, headers),
    params({ schoolId: FIRST }),
  );

beforeAll(async () => {
  world = await createTestWorld();
  operator = await account("district_official", true);
  funder = await account("buyer", false);
  const file = schoolsFromCsv(
    toCsv([
      ["NatEmis", "School name", "Town", "District", "Province", "Phase", "Learners"],
      ...Array.from({ length: COUNT }, (_, i) => [
        String(700_000_001 + i),
        `Made-up School ${i + 1}`,
        `Town ${i % 400}`,
        `District ${i % 75}`,
        PROVINCES[i % PROVINCES.length],
        i % 3 ? "Primary School" : "Secondary School",
        i % 1500,
      ]),
    ]),
  );
  expect(file.problems).toEqual([]);
  rows = file.rows;
}, 120_000);
afterAll(() => world.close());

it("previews without saving, then imports, and a second run adds nothing", async () => {
  expect(await sendAll(false)).toEqual({ added: COUNT, listed: 0 });
  expect(await realSchools()).toBe(0);
  expect(await sendAll(true)).toEqual({ added: COUNT, listed: 0 });
  expect(await sendAll(true)).toEqual({ added: 0, listed: COUNT });
  expect(await realSchools()).toBe(COUNT);
  const zero = { ...rows[0], emis: `0${rows[0].emis}` };
  expect(await body(await send([zero], true))).toMatchObject({ added: 0, listed: 1 });
}, 300_000);

it("refuses everyone but an operator", async () => {
  expect((await send(rows.slice(0, 1), true, {})).status).toBe(401);
  expect((await send(rows.slice(0, 1), true, funder)).status).toBe(403);
  expect((await join(funder)).status).toBe(403);
});

it("searches and pages in the database, quickly", async () => {
  const started = Date.now();
  const found = await search("q=school+24999");
  expect(Date.now() - started).toBeLessThan(2_000);
  expect(found.headers.get("x-total-count")).toBe("1");
  const [school] = await body<{ name: string; participation: string }[]>(found);
  expect(school).toMatchObject({
    name: "Made-up School 24999",
    participation: "invited",
  });
  const ids = new Set<string>();
  for (const page of [0, 1, 2]) {
    const list = await body<{ id: string }[]>(await search(`q=made-up&page=${page}`));
    expect(list).toHaveLength(24);
    list.forEach((s) => ids.add(s.id));
  }
  expect(ids.size).toBe(72);
  // A percent sign is a letter to look for, not a wildcard.
  expect((await search("q=100%25")).headers.get("x-total-count")).toBe("0");
});

it("lists a school as taking part only once an operator records it", async () => {
  expect((await join(operator)).status).toBe(200);
  const [first] = await body<{ participation: string }[]>(await search("q=700000001"));
  expect(first.participation).toBe("participating");
});

it("leaves out a school that may already be listed without its number", async () => {
  await world.ctx.db
    .update(schema.institutions)
    .set({ externalRef: null })
    .where(eq(schema.institutions.slug, "school-700000002"));
  const result = await body<ImportResult>(await send([rows[1]], true));
  expect(result).toMatchObject({ added: 0, listed: 0, unsure: [{ emis: "700000002" }] });
});

it("pages the public feed over many reports", async () => {
  const [sample] = await world.ctx.db.select().from(schema.reports).limit(1);
  const [school] = await world.ctx.db
    .select()
    .from(schema.institutions)
    .where(eq(schema.institutions.slug, FIRST));
  await world.ctx.db.execute(sql`
    insert into reports (id, reference, institution_id, category, title, description,
      location, status, commitment, created_at, updated_at)
    select gen_random_uuid(), 'BB-2031-' || lpad(n::text, 6, '0'), ${school.id}, 'water',
      'Hiddenword', 'x', '', 'submitted', ${sample.commitment}, ${sample.createdAt},
      ${sample.updatedAt}
    from generate_series(1, 5000) n`);
  const started = Date.now();
  const feed = await issuesRoute.GET(
    jsonRequest("GET", `/api/issues?schoolId=${school.id}&page=3`),
  );
  expect(Date.now() - started).toBeLessThan(2_000);
  expect(feed.headers.get("x-total-count")).toBe("5000");
  expect(await body<unknown[]>(feed)).toHaveLength(24);
  const hidden = await issuesRoute.GET(
    jsonRequest("GET", "/api/issues?query=hiddenword"),
  );
  expect(hidden.headers.get("x-total-count")).toBe("0");
});
