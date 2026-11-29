import { describe, expect, it } from "vitest";
import { DEMO_TEMPLATE, withLatestWalkThrough } from "./guided";

describe("public lists and the walk-through case", () => {
  it("keep every other report and only the newest walk-through copy", () => {
    const rows = [
      { id: "a", title: DEMO_TEMPLATE.title, createdAt: "2026-11-29T08:00:00.000Z" },
      { id: "b", title: "Broken window in Room 4", createdAt: "2026-11-20T08:00:00.000Z" },
      { id: "c", title: DEMO_TEMPLATE.title, createdAt: "2026-11-29T10:00:00.000Z" },
      { id: "d", title: DEMO_TEMPLATE.title, createdAt: "2026-11-29T09:00:00.000Z" },
    ];
    expect(withLatestWalkThrough(rows).map((r) => r.id)).toEqual(["b", "c"]);
  });

  it("change nothing when there is no walk-through case", () => {
    const rows = [{ id: "b", title: "Broken window in Room 4", createdAt: "2026-11-20" }];
    expect(withLatestWalkThrough(rows)).toEqual(rows);
  });
});
