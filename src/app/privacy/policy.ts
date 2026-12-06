/**
 * The version of the privacy notice and the terms that people accept. Change
 * it whenever the words of either page change: everyone is then asked again
 * on their account page. Drop "draft" only after a lawyer approves the text.
 */
export const POLICY_VERSION = "draft-2026-12-07";

/**
 * Who runs BonaWork, for the legal pages. Null shows as a visible gap. The
 * owner fills these in; nobody else guesses them.
 */
export const COMPANY: Record<
  "registeredName" | "registrationNumber" | "address" | "informationOfficer" | "contact",
  string | null
> = {
  registeredName: null,
  registrationNumber: null,
  address: null,
  informationOfficer: null,
  contact: null,
};
