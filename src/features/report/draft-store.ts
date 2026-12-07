import type { IssueCategory, LearnerImpact } from "@/data/types";
import type { ListedSchool } from "@/features/schools/api";
import type { Sent } from "./send";

/**
 * What a half-written report keeps on this phone, so a dropped connection or
 * a closed tab does not lose it. Photos are in `photo-store.ts`.
 */
export interface Draft {
  /** Sent with the report, so sending it again never makes a second one. */
  key: string;
  /** Set once the person said the report is about something broken. */
  broken?: boolean;
  step: number;
  school: ListedSchool | null;
  category: IssueCategory | "";
  text: string;
  location: string;
  anonymous: boolean;
  impact: LearnerImpact;
  /** Set once the report arrived and only photos are left to send. */
  sent: Sent | null;
  savedAt: number;
}

const KEY = "bona:report-draft-2";
/** A draft can name a place or a problem, so it does not stay on a shared phone for long. */
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;

/** `crypto.randomUUID` is missing on plain http and on older phones. */
function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((n) => n.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

export const emptyDraft = (): Draft => ({
  key: newKey(),
  step: 0,
  school: null,
  category: "",
  text: "",
  location: "",
  anonymous: false,
  impact: {},
  sent: null,
  savedAt: 0,
});

export function readDraft(): Draft | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    const draft = raw ? (JSON.parse(raw) as Draft) : null;
    return draft?.key && Date.now() - draft.savedAt < KEEP_MS ? draft : null;
  } catch {
    return null;
  }
}

export function saveDraft(draft: Draft) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch {
    // Private mode or a full store: the form still works, it just forgets on reload.
  }
}

export function clearDraft() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}
