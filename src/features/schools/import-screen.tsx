"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { control } from "@/features/accounts/form";
import { OperatorGate, OperatorHeading } from "@/features/accounts/operator-screen";
import type { ImportResult } from "@/server/reports/school-import";
import { findSchools, readData, usePages, useSettled, type ListedSchool } from "./api";
import { schoolsFromCsv, type SchoolFile, type SchoolRow } from "./csv";
import { MoreButton } from "./more-button";

/** The server takes this many schools in one request. */
const BATCH = 2_500;

const post = (path: string, payload: object) =>
  fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });

async function sendRows(
  rows: SchoolRow[],
  apply: boolean,
  onProgress: (done: number) => void,
): Promise<ImportResult> {
  const total: ImportResult = { added: 0, listed: 0, unsure: [] };
  for (let i = 0; i < rows.length; i += BATCH) {
    const part = await readData<ImportResult>(
      await post("/api/schools/import", { rows: rows.slice(i, i + BATCH), apply }),
    );
    total.added += part.added;
    total.listed += part.listed;
    total.unsure.push(...part.unsure);
    onProgress(Math.min(i + BATCH, rows.length));
  }
  return total;
}

const number = (n: number) => n.toLocaleString("en-ZA");
const messageOf = (caught: unknown) =>
  caught instanceof Error ? caught.message : "Something went wrong. Try again.";

/** `/schools/import`: an operator adds a list of schools and records which ones join. */
export function ImportSchoolsPage() {
  return (
    <OperatorGate>
      <div className="page-wrap flex flex-col gap-10 py-10 sm:py-14">
        <OperatorHeading
          title="Import schools"
          lead="Add schools from an official list. Each one is listed as not taking part until you record that it agreed."
        />
        <ImportFile />
        <JoinSchool />
      </div>
    </OperatorGate>
  );
}

function ImportFile() {
  const [file, setFile] = useState<SchoolFile | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function work(rows: SchoolRow[], apply: boolean) {
    setError(null);
    setBusy("Starting…");
    try {
      const result = await sendRows(rows, apply, (n) =>
        setBusy(`${apply ? "Added" : "Checked"} ${number(n)} of ${number(rows.length)}`),
      );
      if (apply) setDone(result);
      else setPreview(result);
    } catch (caught) {
      setError(
        apply
          ? `${messageOf(caught)} Some schools may already be added. It is safe to import the same file again.`
          : messageOf(caught),
      );
    }
    setBusy(null);
  }

  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    setFile(null);
    setPreview(null);
    setDone(null);
    setError(null);
    try {
      const read = schoolsFromCsv(await chosen.text());
      setFile(read);
      if (read.rows.length) await work(read.rows, false);
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  return (
    <section className="flex max-w-[680px] flex-col gap-4 rounded-2xl border border-line bg-surface p-5">
      <label className="flex flex-col gap-1.5 font-medium">
        School list (CSV file)
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={busy !== null}
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = "";
          }}
          className="min-h-12 max-w-full"
        />
      </label>
      <p className="text-sm text-muted">
        The first line needs these columns: EMIS, name, town, district, province, phase.
        Learners is optional.
      </p>
      {busy ? <p role="status">{busy}</p> : null}
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      {file && file.rows.length === 0 ? (
        <p role="alert">No line in the file can be used. {file.problems[0]?.message}</p>
      ) : null}
      {file && preview && !done ? (
        <div className="flex flex-col gap-3" data-testid="import-preview">
          <h2 className="text-xl font-semibold">Preview: nothing is saved yet</h2>
          <ul className="list-disc pl-5">
            <li>{number(preview.added)} new schools</li>
            <li>{number(preview.listed)} already listed, which stay as they are</li>
            <li>
              {number(preview.unsure.length)} left out because a school with the same name
              is listed without an EMIS number
            </li>
            <li>{number(file.problems.length)} lines that cannot be used</li>
          </ul>
          {preview.unsure.length + file.problems.length > 0 ? (
            <details>
              <summary className="min-h-11 cursor-pointer py-2 font-medium">
                See what was left out (up to 50 of each)
              </summary>
              <ul className="text-sm">
                {preview.unsure.slice(0, 50).map((s) => (
                  <li key={s.emis}>
                    {s.emis} {s.name}
                  </li>
                ))}
                {file.problems.slice(0, 50).map((p) => (
                  <li key={p.line}>
                    Line {p.line}: {p.message}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <Button
            className="self-start"
            disabled={preview.added === 0}
            loading={busy !== null}
            onClick={() => work(file.rows, true)}
          >
            Add {number(preview.added)} schools
          </Button>
        </div>
      ) : null}
      {done ? (
        <p role="status" className="font-medium">
          Added {number(done.added)} schools. None of them takes part until you record it
          below.
        </p>
      ) : null}
    </section>
  );
}

function JoinSchool() {
  const [text, setText] = useState("");
  const [joined, setJoined] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const q = useSettled(text.trim());
  const list = usePages<ListedSchool>(`join:${q}`, (page) =>
    q ? findSchools(q, page) : Promise.resolve({ rows: [], total: 0 }),
  );

  async function join(school: ListedSchool) {
    setBusy(school.id);
    setError(null);
    try {
      await readData(await post(`/api/schools/${school.id}/participation`, {}));
      setJoined((now) => [...now, school.id]);
    } catch (caught) {
      setError(messageOf(caught));
    }
    setBusy(null);
  }

  return (
    <section className="flex max-w-[680px] flex-col gap-4">
      <h2 className="text-xl font-semibold">A school agreed to take part</h2>
      <label className="flex flex-col gap-1.5 font-medium">
        Find the school by name, town or EMIS number
        <input
          type="search"
          className={control}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {error || list.error ? (
        <p role="alert" className="font-medium text-danger">
          {error ?? "The schools did not load. Type the name again."}
        </p>
      ) : null}
      {q && list.rows?.length === 0 ? <p role="status">No school matches.</p> : null}
      <ul className="flex flex-col">
        {list.rows?.map((s) => (
          <li
            key={s.id}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
          >
            <span>
              <span className="block font-semibold">{s.name}</span>
              <span className="text-sm text-muted">
                {s.town}, {s.province}
              </span>
            </span>
            {s.participation === "participating" || joined.includes(s.id) ? (
              <span className="font-medium">Taking part</span>
            ) : s.acceptsReports ? (
              <span className="text-muted">Walk-through school</span>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                loading={busy === s.id}
                aria-label={`${s.name} agreed to take part`}
                onClick={() => join(s)}
              >
                It agreed
              </Button>
            )}
          </li>
        ))}
      </ul>
      <MoreButton list={list} />
    </section>
  );
}
