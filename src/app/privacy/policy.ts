/**
 * The version of the privacy notice and the terms that people accept. Change
 * it whenever the words of either page change: everyone is then asked again
 * on their account page. Drop "draft" only after a lawyer approves the text.
 */
export const POLICY_VERSION = "draft-2026-12-09";

/**
 * Who runs BonaWork, for the legal pages. Null shows as a visible gap. The
 * owner fills these in; nobody else guesses them. The details of a person
 * are never written here, because the repository is public: they come from
 * settings on the server (`companyFacts`).
 */
export const COMPANY: Record<
  | "registeredName"
  | "registrationNumber"
  | "address"
  | "informationOfficer"
  | "contact"
  | "databaseRegion",
  string | null
> = {
  registeredName: "Skhokho Laboratory (Pty) Ltd, trading as Skhokho Labs",
  registrationNumber: "2026/223118/07",
  address: null,
  informationOfficer: null,
  contact: null,
  databaseRegion: null,
};

type Source = Record<string, string | undefined>;
const setting = (value: string | undefined) => value?.trim() || null;

/**
 * The facts as the pages show them: the settings fill what the code leaves
 * empty. Read on the server only; the pages are built with them, so a change
 * needs a new deployment.
 */
export function companyFacts(source: Source = process.env): typeof COMPANY {
  return {
    ...COMPANY,
    address: setting(source.BONAWORK_COMPANY_ADDRESS) ?? COMPANY.address,
    informationOfficer:
      setting(source.BONAWORK_INFORMATION_OFFICER) ?? COMPANY.informationOfficer,
    contact: setting(source.BONAWORK_INFORMATION_CONTACT) ?? COMPANY.contact,
    databaseRegion: setting(source.BONAWORK_DATABASE_REGION) ?? COMPANY.databaseRegion,
  };
}
