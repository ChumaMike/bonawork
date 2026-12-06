/** Reading and writing CSV, and turning a school list into rows to import. */
import { PROVINCES, type Province } from "@/shared";

export type Phase = "primary" | "secondary" | "combined" | "special";

export interface SchoolRow {
  emis: string;
  name: string;
  town: string;
  district: string;
  province: Province;
  phase: Phase;
  learners: number | null;
}

/** Splits CSV text into rows. Handles quotes, line breaks inside them, and `;` files. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, "");
  const first = source.slice(0, source.search(/\r|\n|$/));
  const comma = first.split(";").length > first.split(",").length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (source[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === comma) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && source[i + 1] === "\n") i++;
      rows.push([...row, cell]);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((value) => value.trim()));
}

/**
 * One safe CSV cell. A value a spreadsheet would run as a formula gets an
 * apostrophe in front, so it opens as text.
 */
export function csvCell(value: string | number | null): string {
  if (typeof value === "number") return String(value);
  const text = value ?? "";
  const safe = /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** The mark at the start makes Excel read the file as UTF-8. */
export const toCsv = (rows: (string | number | null)[][]): string =>
  `﻿${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;

/** The same EMIS number with and without its leading zeros is one school. */
export const emisKey = (emis: string): string => emis.trim().replace(/^0+/, "");

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

const COLUMNS = {
  emis: ["emis", "emisnumber", "emisno", "natemis", "nationalemis"],
  name: ["name", "schoolname", "school", "officialinstitutionname", "institutionname"],
  town: ["town", "towncity", "city", "township", "suburb"],
  district: ["district", "eidistrict", "educationdistrict"],
  province: ["province"],
  phase: ["phase", "phaseped", "phasedoe"],
  learners: ["learners", "learnercount", "numberoflearners"],
};
type Column = keyof typeof COLUMNS;

const PROVINCE_CODES: Record<string, Province> = {
  ec: "eastern_cape",
  fs: "free_state",
  gp: "gauteng",
  gt: "gauteng",
  kzn: "kwazulu_natal",
  lp: "limpopo",
  mp: "mpumalanga",
  nc: "northern_cape",
  nw: "north_west",
  wc: "western_cape",
};

const provinceOf = (text: string): Province | null =>
  PROVINCE_CODES[plain(text)] ?? PROVINCES.find((p) => plain(p) === plain(text)) ?? null;

function phaseOf(text: string): Phase | null {
  const value = plain(text);
  if (/special|lsen/.test(value)) return "special";
  if (/combined|intermediate/.test(value)) return "combined";
  if (/secondary|high/.test(value)) return "secondary";
  return /primary/.test(value) ? "primary" : null;
}

export interface SchoolFile {
  rows: SchoolRow[];
  /** Lines that cannot be imported, with the line's place in the file. */
  problems: { line: number; message: string }[];
}

/** Reads a school list. Throws when a needed column is missing. */
export function schoolsFromCsv(text: string): SchoolFile {
  const [head = [], ...lines] = parseCsv(text);
  const titles = head.map(plain);
  const at = (key: Column) =>
    COLUMNS[key].map((name) => titles.indexOf(name)).find((i) => i >= 0) ?? -1;
  const needed: Column[] = ["emis", "name", "town", "district", "province", "phase"];
  const missing = needed.filter((key) => at(key) < 0);
  if (missing.length) {
    const names = missing.map((key) => (key === "emis" ? "EMIS" : key));
    throw new Error(`The file has no column for: ${names.join(", ")}.`);
  }
  const index = new Map([...needed, "learners" as const].map((key) => [key, at(key)]));
  const out: SchoolFile = { rows: [], problems: [] };
  const seen = new Set<string>();
  lines.forEach((line, i) => {
    const get = (key: Column) => (line[index.get(key) ?? -1] ?? "").trim();
    const emis = get("emis").replace(/\s/g, "");
    const province = provinceOf(get("province"));
    const phase = phaseOf(get("phase"));
    const refuse = (message: string) => void out.problems.push({ line: i + 2, message });
    if (!/^\d{6,12}$/.test(emis) || !emisKey(emis)) {
      return refuse(`"${get("emis").slice(0, 30)}" is not an EMIS number.`);
    }
    if (seen.has(emisKey(emis))) return refuse(`EMIS ${emis} is in the file twice.`);
    if (get("name").length < 3) return refuse("The school's name is missing.");
    if (!province) return refuse(`"${get("province").slice(0, 30)}" is not a province.`);
    if (!phase) return refuse(`"${get("phase").slice(0, 30)}" is not a phase we know.`);
    seen.add(emisKey(emis));
    const learners = get("learners").replace(/\s/g, "");
    out.rows.push({
      emis,
      name: get("name").slice(0, 200),
      town: get("town").slice(0, 120) || "Not given",
      district: get("district").slice(0, 120) || "Not given",
      province,
      phase,
      learners: /^\d{1,5}$/.test(learners) ? Number(learners) : null,
    });
  });
  return out;
}
