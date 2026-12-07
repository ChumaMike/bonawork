/**
 * Sending a report from a phone. The report goes first, without files, then
 * each photo on its own: the host refuses a request over 4.5 MB, and a photo
 * that fails must not lose the report.
 */
import { getApi } from "@/data/api";
import type { IssueCategory, LearnerImpact, SubmissionReceipt } from "@/data/types";
import { fingerprint } from "@/components/file-picker";
import { shrinkPhoto } from "@/features/evidence/upload";
import { readData } from "@/features/schools/api";

export interface ReportToSend {
  /** Made once per draft, so a second send returns the first report. */
  submissionKey: string;
  schoolId: string;
  category: IssueCategory;
  text: string;
  location: string;
  anonymous: boolean;
  impact?: LearnerImpact;
  /** The hidden field. People leave it empty. */
  trap: string;
}

export type Sent = SubmissionReceipt & {
  publication?: "public" | "waiting" | "declined";
  /** Lets a signed-out phone add its photos. Sent by the server once Tab 1's part is joined. */
  uploadPass?: string;
};

/** The first sentence, as the report's title. */
export function titleOf(text: string): string {
  const all = text.trim().replace(/\s+/g, " ");
  const first = all.split(/(?<=[.!?])\s/)[0] ?? all;
  return (first.length >= 3 ? first : all).slice(0, 140);
}

/** The one place a photo is made ready. Tab 5: switch this to Tab 1's `preparePhoto`. */
export const readyPhoto = (file: File): Promise<File> => shrinkPhoto(file);

export async function sendReport(report: ReportToSend): Promise<Sent> {
  const fields = {
    schoolId: report.schoolId,
    category: report.category,
    title: titleOf(report.text),
    description: report.text.trim(),
    location: report.location.trim(),
    anonymous: report.anonymous,
  };
  const api = getApi();
  if (api.source === "fixture") {
    return api.submitReport({ ...fields, impact: report.impact, evidence: [] });
  }
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, String(value));
  form.set("submissionKey", report.submissionKey);
  form.set("leave_empty", report.trap);
  if (report.impact) form.set("impact", JSON.stringify(report.impact));
  return readData<Sent>(
    await fetch("/api/reports", {
      method: "POST",
      credentials: "same-origin",
      body: form,
    }),
  );
}

/** Adds one photo to a report that was sent. Safe to call again for the same photo. */
export async function sendPhoto(
  sent: Pick<Sent, "issueId" | "uploadPass">,
  file: File,
  options: { anonymous: boolean; again: boolean },
): Promise<void> {
  const api = getApi();
  if (api.source === "fixture") {
    await api.addEvidence(sent.issueId, [await fingerprint(file)], "problem");
    return;
  }
  const form = new FormData();
  form.set("purpose", "problem");
  form.append("evidence", file, "photo");
  const response = await fetch(
    `/api/issues/${encodeURIComponent(sent.issueId)}/evidence`,
    {
      method: "POST",
      // An anonymous report's photo must not carry the person's account.
      credentials: options.anonymous ? "omit" : "same-origin",
      headers: sent.uploadPass ? { "x-upload-pass": sent.uploadPass } : {},
      body: form,
    },
  );
  // An earlier try did arrive: the server already has this photo.
  if (response.status === 409 && options.again) return;
  await readData(response);
}
