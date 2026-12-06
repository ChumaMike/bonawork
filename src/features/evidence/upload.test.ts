/**
 * Sending a file on a weak connection: it tries again when the connection
 * drops, never doubles a file up, and does not argue with a refusal.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/data/errors";
import { sendEvidence, type CaseEvidence } from "./upload";

const LIST: CaseEvidence = { items: [], canAdd: [], canRemove: false };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const ok = () => json(201, { data: LIST });
const input = {
  file: new File([new Uint8Array([1, 2, 3])], "pipe.jpg", { type: "image/jpeg" }),
  document: "delivery" as const,
  milestone: 0 as const,
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Runs the send to its end, letting every wait between tries pass. */
async function settle<T>(run: Promise<T>): Promise<T | Error> {
  const result = run.then(
    (value) => value,
    (error: Error) => error,
  );
  await vi.runAllTimersAsync();
  return result;
}

describe("sendEvidence", () => {
  it("sends once when the connection holds", async () => {
    fetchMock.mockResolvedValueOnce(ok());
    expect(await settle(sendEvidence("r1", input))).toEqual(LIST);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/issues/r1/case-evidence");
    const form = init.body as FormData;
    expect(form.get("document")).toBe("delivery");
    expect(form.get("milestone")).toBe("0");
  });

  it("tries again after a dropped connection and reports each try", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(ok());
    const seen: string[] = [];
    const result = await settle(
      sendEvidence("r1", input, (state, attempt) => seen.push(`${state}${attempt}`)),
    );
    expect(result).toEqual(LIST);
    expect(seen).toEqual(["sending1", "waiting1", "sending2", "waiting2", "sending3"]);
  });

  it("counts 'already attached' as sent when an earlier try may have arrived", async () => {
    const conflict = () =>
      json(409, { error: { code: "conflict", message: "Already attached." } });
    fetchMock
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(conflict())
      .mockResolvedValueOnce(json(200, { data: LIST }));
    expect(await settle(sendEvidence("r1", input))).toEqual(LIST);
    // The third call is the list being read again, not another upload.
    expect((fetchMock.mock.calls[2] as [string, RequestInit])[1].method).toBeUndefined();
  });

  it("reports 'already attached' on the first try: the file really is a duplicate", async () => {
    fetchMock.mockResolvedValueOnce(
      json(409, { error: { code: "conflict", message: "Already attached." } }),
    );
    const result = await settle(sendEvidence("r1", input));
    expect(result).toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a refusal", async () => {
    fetchMock.mockResolvedValueOnce(
      json(403, { error: { code: "forbidden", message: "Not your seat." } }),
    );
    const result = await settle(sendEvidence("r1", input));
    expect(result).toBeInstanceOf(ApiError);
    expect((result as ApiError).message).toBe("Not your seat.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a passing server problem, then gives up with a plain message", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const result = await settle(sendEvidence("r1", input));
    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toMatch(/could not be sent/);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
