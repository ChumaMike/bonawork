import { readData } from "@/features/schools/api";
import type { SafetyService } from "../../../database/schema";
import type { ModerationDecision, ModerationItem } from "@/server/reports/moderation";

export type { ModerationDecision, ModerationItem };
export type View = "waiting" | "decided" | "safety";

export const REASONS = [
  ["safeguarding", "It is about abuse, violence or a child in danger"],
  ["names_person", "It is about a person, not something broken"],
  ["not_a_repair", "It is not about something to repair"],
  ["duplicate", "It repeats another report"],
  ["spam", "It is spam"],
] as const;
export type Reason = (typeof REASONS)[number][0];

export const loadReports = (view: View, page: number) =>
  fetch(`/api/reports/moderation?view=${view}&page=${page}`, {
    credentials: "same-origin",
  }).then((r) =>
    readData<{
      items: ModerationItem[];
      waiting: number;
      safetyOpen: number;
      more: boolean;
    }>(r),
  );

export const decide = (reportId: string, decision: ModerationDecision) =>
  post("/api/reports/moderation", { reportId, ...decision });

export const recordCall = (call: {
  reportId: string;
  service: SafetyService;
  phonedAt: string;
  caseNumber: string;
}) => post("/api/reports/safety-calls", call);

const post = (url: string, body: object) =>
  fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then((r) => readData<unknown>(r));
