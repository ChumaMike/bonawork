/** A spreadsheet file. A cell that could run as a formula is made plain text. */
export type Cell = string | number | null;

const cell = (value: Cell): string => {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const safe = /^\s*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** The first character tells Excel the file is UTF-8. */
export const toCsv = (rows: Cell[][]): string =>
  `﻿${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
