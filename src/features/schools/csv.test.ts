import { expect, it } from "vitest";
import { csvCell, parseCsv, schoolsFromCsv } from "./csv";

it("reads quotes, line breaks inside them, and semicolon files", () => {
  expect(parseCsv('a,b\r\n"x, ""y""\nz",2\n\n')).toEqual([
    ["a", "b"],
    ['x, "y"\nz', "2"],
  ]);
  expect(parseCsv("a;b\n1;2")).toEqual([
    ["a", "b"],
    ["1", "2"],
  ]);
});

it("stops a spreadsheet from running a cell as a formula", () => {
  for (const bad of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", " =1", "\n=1", "＝1"]) {
    expect(csvCell(bad), bad).toMatch(/^"'/);
  }
  expect(csvCell('Broken "tap"')).toBe('"Broken ""tap"""');
  expect(csvCell(-5)).toBe("-5");
});

it("says which lines of a school list cannot be used, and which columns are missing", () => {
  const file = schoolsFromCsv(
    [
      "EMIS,Name,Town,District,Province,Phase",
      "700400123,Thuto Primary,Soweto,Johannesburg Central,GP,Primary",
      "0700400123,Again,Soweto,JC,GP,Primary",
      "abc,No Number,Soweto,JC,GP,Primary",
      "700400124,Far School,X,Y,Mars,Primary",
    ].join("\n"),
  );
  expect(file.rows).toHaveLength(1);
  expect(file.rows[0]).toMatchObject({ province: "gauteng", phase: "primary" });
  expect(file.problems.map((p) => p.line)).toEqual([3, 4, 5]);
  expect(() => schoolsFromCsv("Name,Town\nA,B")).toThrow(/EMIS/);
});
