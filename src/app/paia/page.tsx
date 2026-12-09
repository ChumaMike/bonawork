import type { Metadata } from "next";
import Link from "next/link";
import { DraftPage, Fact, Points, Section } from "../privacy/draft";

export const metadata: Metadata = {
  title: "PAIA manual (draft)",
  robots: { index: false },
};

const link = "font-semibold text-brand-strong underline";

/**
 * The manual every private company must publish under section 51 of the
 * Promotion of Access to Information Act. It follows the Information
 * Regulator's template, in plain words.
 */
export default function Page() {
  return (
    <DraftPage title="PAIA manual">
      <p>
        The Promotion of Access to Information Act (PAIA) lets anyone ask for records a
        company holds. This manual says what records we hold and how to ask for them.
      </p>

      <Section title="Who we are">
        <p>
          <Fact name="registeredName" label="registered name" />, registration number{" "}
          <Fact name="registrationNumber" label="company number" />, runs BonaWork.
        </p>
        <Points>
          <li>
            Address: <Fact name="address" label="company address" />
          </li>
          <li>
            Information Officer: <Fact name="informationOfficer" label="name" />
          </li>
          <li>
            Email: <Fact name="contact" label="email address" />
          </li>
        </Points>
      </Section>

      <Section title="The Regulator's guide">
        <p>
          The Information Regulator publishes a guide on how to use PAIA, in each official
          language. Ask the Regulator for it, or find it on inforegulator.org.za.
        </p>
      </Section>

      <Section title="Records you can see without asking">
        <Points>
          <li>
            Public repairs and their steps, on this website, with labels instead of names.
          </li>
          <li>
            Our{" "}
            <Link href="/privacy" className={link}>
              privacy notice
            </Link>{" "}
            and{" "}
            <Link href="/terms" className={link}>
              terms of use
            </Link>
            .
          </li>
        </Points>
      </Section>

      <Section title="Records we hold">
        <Points>
          <li>Company records: registration documents, agreements with suppliers.</li>
          <li>
            Accounts: names, email addresses, roles, schools and organisations, and what
            each account did.
          </li>
          <li>
            Repairs: reports, photos and documents, quotes, the checks and the
            reviewers&apos; checklists, objections, and what the funder and contractor
            said about each payment.
          </li>
          <li>Requests about personal information and how they were answered.</li>
          <li>Records of emails we sent and whether they arrived.</li>
        </Points>
      </Section>

      <Section title="Personal information we process">
        <p>
          Why we process it, whose it is, who receives it and where it is kept are in our{" "}
          <Link href="/privacy" className={link}>
            privacy notice
          </Link>
          . We protect it with access limited to the people on each repair, encrypted
          connections, private storage for files, two-step login for our operators and
          daily backups.
        </p>
      </Section>

      <Section title="How to ask for a record">
        <Points>
          <li>
            Fill in Form 2 of the PAIA Regulations (from the Information Regulator) and
            email it to the Information Officer.
          </li>
          <li>Say which record you want, and how you want to receive it.</li>
          <li>
            If you ask for someone else, say in what capacity and include proof that you
            may.
          </li>
          <li>
            We may charge the fees set in the PAIA Regulations. We tell you the amount
            first.
          </li>
          <li>
            We answer within 30 days. We may refuse a record for a reason the Act allows,
            for example to protect another person&apos;s privacy, and we then say why.
          </li>
          <li>
            If you disagree with our answer, you can complain to the Information Regulator
            or go to court.
          </li>
        </Points>
        <p>
          Your own personal information you can also ask for on{" "}
          <Link href="/account" className={link}>
            your account page
          </Link>
          , free.
        </p>
      </Section>

      <Section title="Where to find this manual">
        <p>
          On this page, and on request from the Information Officer, free. We update it
          when anything in it changes.
        </p>
      </Section>
    </DraftPage>
  );
}
