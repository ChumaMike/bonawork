import type { Metadata } from "next";
import Link from "next/link";
import { DraftPage, Fact, Points, Section } from "../privacy/draft";

export const metadata: Metadata = {
  title: "Terms of use (draft)",
  robots: { index: false },
};

export default function Page() {
  return (
    <DraftPage title="Terms of use">
      <p>
        These are the rules for using BonaWork, run by{" "}
        <Fact name="registeredName" label="registered name of Skhokho Labs" />,
        registration number <Fact name="registrationNumber" label="company number" />,{" "}
        <Fact name="address" label="company address" />.
      </p>

      <Section title="What BonaWork does">
        <p>
          BonaWork records a school repair from the report to the last check, and shows
          who did each step. It is a pilot. It does not do the repair, employ the
          contractor or guarantee the work.
        </p>
        <p>
          BonaWork does not hold or move money. At a real school the funder pays the
          contractor directly, by bank transfer, and each side records what happened. A
          funder&apos;s commitment is a promise: BonaWork cannot make a funder pay. The
          walk-through uses test rand.
        </p>
      </Section>

      <Section title="Your account">
        <Points>
          <li>Accounts are by invitation. Use your own name and email address.</li>
          <li>Do not share your password or let someone else act as you.</li>
          <li>Tell us at once if you think someone else has used your account.</li>
          <li>We can suspend an account that breaks these rules.</li>
        </Points>
      </Section>

      <Section title="What you add">
        <Points>
          <li>Tell the truth. Do not add a photo from another job or another place.</li>
          <li>Do not photograph learners, or add ID documents.</li>
          <li>Do not name people in a report. Describe the problem and where it is.</li>
          <li>
            We can remove a file that should not be there. The record says that it was
            removed.
          </li>
        </Points>
      </Section>

      <Section title="Checks and disagreements">
        <Points>
          <li>
            A repair is verified only when an independent reviewer signs for it. A school
            or a contractor saying it is finished is a claim.
          </li>
          <li>A reviewer must have no link to the school or the contractor.</li>
          <li>
            A school can object to a signed check before its waiting time ends. A BonaWork
            operator with no part in the repair decides.
          </li>
          <li>Bona AI can explain and suggest. It never approves or signs anything.</li>
        </Points>
      </Section>

      <Section title="Danger">
        <p>
          BonaWork is not an emergency service. If someone is in danger, phone 112 from a
          cellphone, or 10111 for the police, and tell the school.
        </p>
      </Section>

      <Section title="Still to be written with a lawyer">
        <p>
          Responsibility for loss, ending the agreement, changes to these terms, and which
          court decides a dispute.
        </p>
      </Section>

      <p>
        See also the{" "}
        <Link href="/privacy" className="font-semibold text-brand-strong underline">
          privacy notice
        </Link>
        .
      </p>
    </DraftPage>
  );
}
