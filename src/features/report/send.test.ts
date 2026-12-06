import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/data/api", () => ({ getApi: () => ({ source: "live" }) }));
import { sendPhoto, sendReport, titleOf } from "./send";

const reply = (status: number, body: object) =>
  vi.fn(async () => Response.json(body, { status }));
const photo = new File(["x"], "IMG_Lindiwe.jpg", { type: "image/jpeg" });
const sent = { issueId: "r1", uploadPass: "pass" };
afterEach(() => vi.unstubAllGlobals());

it("uses the first sentence as the title", () => {
  expect(titleOf("The tap leaks. It has for weeks.")).toBe("The tap leaks.");
  expect(titleOf("x".repeat(300))).toHaveLength(140);
});

it("sends the report with its key and no files", async () => {
  const fetch = reply(201, { data: { reference: "BB-2026-000001" } });
  vi.stubGlobal("fetch", fetch);
  await sendReport({
    submissionKey: "k1",
    schoolId: "s1",
    category: "water",
    text: "The tap leaks.",
    location: "",
    anonymous: false,
    trap: "",
  });
  const form = (fetch.mock.calls as unknown as [string, RequestInit][])[0][1]
    .body as FormData;
  expect(form.get("submissionKey")).toBe("k1");
  expect(form.getAll("evidence")).toEqual([]);
});

it("sends an anonymous photo without the account, with the pass and no file name", async () => {
  const fetch = reply(201, { data: [] });
  vi.stubGlobal("fetch", fetch);
  await sendPhoto(sent, photo, { anonymous: true, again: false });
  const init = (fetch.mock.calls as unknown as [string, RequestInit][])[0][1];
  expect(init.credentials).toBe("omit");
  expect(init.headers).toEqual({ "x-upload-pass": "pass" });
  expect(((init.body as FormData).get("evidence") as File).name).toBe("photo");
});

it("counts 'already attached' as sent only on a second try", async () => {
  vi.stubGlobal("fetch", reply(409, { error: { code: "conflict", message: "Again" } }));
  await expect(
    sendPhoto(sent, photo, { anonymous: false, again: false }),
  ).rejects.toThrow("Again");
  await sendPhoto(sent, photo, { anonymous: false, again: true });
});
