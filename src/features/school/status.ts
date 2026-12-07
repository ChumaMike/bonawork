/** Where a report stands, in words a governing body can read. */
export type SchoolStatus =
  "new" | "open" | "claimed" | "verified" | "disputed" | "declined";

export const STATUS_TEXT: Record<SchoolStatus, string> = {
  new: "New report",
  open: "Open",
  claimed: "School says it is finished. Not checked yet",
  verified: "Checked by an independent reviewer",
  disputed: "Disputed",
  declined: "Declined by the school",
};

/** Who is phoned about a safety concern. */
export const SAFETY_SERVICE_NAME = {
  police: "the police",
  social_development: "Social Development",
  child_protection: "a child protection organisation",
} as const;
