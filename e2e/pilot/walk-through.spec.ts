/**
 * The walk-through still runs from start to finish beside real work: one
 * browser, switching between the test School, Funder, Contractor and Reviewer,
 * on a sample school's repair, with both checks released on Solana devnet.
 * It goes through the routes the walk-through's screens call.
 */
import { expect, test, type APIResponse } from "@playwright/test";

type Envelope<T> = { data?: T; error?: { code: string; message: string } };

async function data<T>(response: APIResponse, what: string): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as Envelope<T>;
  expect(
    response.ok(),
    `${what}: ${response.status()} ${body.error?.message ?? ""}`,
  ).toBeTruthy();
  return body.data as T;
}

type Guided = {
  enabled: boolean;
  demo: {
    caseId: string;
    reference: string;
    status: string;
    template: {
      amounts: [number, number];
      claimNotes: [string, string];
      challengeSeconds: number;
    };
  } | null;
};

test("the walk-through runs to the end on a sample school", async ({ request }) => {
  const read = async () =>
    data<Guided>(await request.get("/api/demo/guided"), "read walk-through");
  const start = await read();
  test.skip(!start.enabled, "The walk-through is switched off on this server.");

  await data(
    await request.post("/api/demo/guided", { data: { restart: false } }),
    "start",
  );
  const { demo } = await read();
  expect(demo).not.toBeNull();
  const at = (path: string) => `/api/issues/${demo!.caseId}${path}`;
  const as = async (person: string) =>
    data(
      await request.post("/api/demo/guided/person", { data: { person } }),
      `switch to ${person}`,
    );

  // A test account still cannot make a real account for anyone.
  await as("school");
  expect(
    (
      await request.post("/api/invites", { data: { role: "supplier", note: "x" } })
    ).status(),
  ).toBe(403);

  await data(await request.post("/api/demo/guided/scope"), "school confirms the job");

  await as("funder");
  await data(
    await request.post(at("/escrow/fund"), {
      data: {
        materials: demo!.template.amounts[0],
        completion: demo!.template.amounts[1],
        challengeSeconds: demo!.template.challengeSeconds,
      },
    }),
    "funder locks the money",
  );

  const review = (index: 0 | 1) => ({
    version: 1,
    caseRef: demo!.reference,
    stage: index === 0 ? "materials" : "completion",
    milestone: index === 0 ? "Materials on site" : "Work done",
    items: [
      {
        id: `check-${index + 1}-seen`,
        text: "Seen on site and matches the confirmed job.",
        lineId: null,
        origin: "reviewer",
        result: "pass",
        note: "",
      },
    ],
    photoWarnings: [],
    reviewedAt: new Date().toISOString(),
  });

  for (const index of [0, 1] as const) {
    await as("contractor");
    await data(
      await request.post(at("/escrow/claim"), {
        data: { index, note: demo!.template.claimNotes[index] },
      }),
      `contractor asks for check ${index + 1}`,
    );
    // The test reviewer takes the seat by starting the check; nobody assigns it.
    await as("reviewer");
    const record = review(index);
    const prepared = await data<{ transaction: string }>(
      await request.post(at("/escrow/verify/prepare"), {
        data: { index, review: record },
      }),
      `reviewer prepares check ${index + 1}`,
    );
    await data(
      await request.post(at("/escrow/verify/submit"), {
        data: { index, transaction: prepared.transaction, review: record },
      }),
      `reviewer signs check ${index + 1}`,
    );
    await as("public");
    await expect
      .poll(
        async () =>
          (await request.post(at("/escrow/release"), { data: { index } })).status(),
        { timeout: 180_000, intervals: [15_000] },
      )
      .toBeLessThan(300);
  }

  const escrow = await data<
    { tranches?: { status: string }[] } & Record<string, unknown>
  >(await request.get(at("/escrow")), "public escrow");
  expect(JSON.stringify(escrow)).toMatch(/released/i);
});
