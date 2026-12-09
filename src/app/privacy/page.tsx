import type { Metadata } from "next";
import Link from "next/link";
import { DraftPage, Fact, Points, Section } from "./draft";

export const metadata: Metadata = {
  title: "Privacy notice (draft)",
  robots: { index: false },
};

const link = "font-semibold text-brand-strong underline";

export default function Page() {
  return (
    <DraftPage title="Privacy notice">
      <p>
        This says what information BonaWork keeps about people, why, and what you can ask
        us to do with it. It is written for the Protection of Personal Information Act
        (POPIA).
      </p>

      <Section title="Who is responsible">
        <p>
          BonaWork is run by{" "}
          <Fact name="registeredName" label="registered name of Skhokho Labs" />,
          registration number <Fact name="registrationNumber" label="company number" />,{" "}
          <Fact name="address" label="company address" />. The Information Officer is{" "}
          <Fact name="informationOfficer" label="name" />, reached at{" "}
          <Fact name="contact" label="email address" />.
        </p>
      </Section>

      <Section title="What we keep">
        <Points>
          <li>
            <strong>If you have an account:</strong> your name, email address, role, your
            school or organisation, a scrambled form of your password, and what you did on
            each repair.
          </li>
          <li>
            <strong>If you report a problem:</strong> what you wrote and the photos you
            added. You do not need an account, and we do not ask for your name.
          </li>
          <li>
            <strong>Photos and documents on a repair:</strong> kept private. Location data
            is removed from photos when they arrive. Documents such as PDFs are kept as
            they were sent.
          </li>
          <li>
            <strong>Emails we send you:</strong> the address, the kind of message and
            whether it was delivered.
          </li>
        </Points>
        <p>
          We do not ask for ID numbers, home addresses or phone numbers to make an
          account.
        </p>
      </Section>

      <Section title="Why we keep it">
        <p>
          We use your information to provide the service you signed up for (the terms of
          use), and because keeping an honest record of public school repairs is in the
          legitimate interest of the schools, funders and communities involved.
        </p>
        <Points>
          <li>So the right person does each step of a repair, and nobody else can.</li>
          <li>So a funder can see that the work was checked before money is released.</li>
          <li>So there is an honest record if people disagree later.</li>
          <li>To tell you when it is your turn.</li>
        </Points>
      </Section>

      <Section title="Who sees it">
        <Points>
          <li>
            <strong>The public</strong> sees the repair and its steps, with labels such as
            “Contractor C-7F3A”. Never your name, email address or the private files.
          </li>
          <li>
            <strong>The people on a repair</strong> (its school, funder, contractor and
            reviewer) see its files. The reviewer does not see payment documents.
          </li>
          <li>
            <strong>BonaWork operators</strong> see names, email addresses and files, to
            run the service. Your organisation&apos;s administrator sees its members.
          </li>
        </Points>
      </Section>

      <Section title="Children">
        <p>
          Please do not photograph learners. If a photo shows a child who can be
          recognised, tell us and we will delete the photo. Children should ask a parent,
          guardian or teacher to make a report for them.
        </p>
      </Section>

      <Section title="Where it is kept">
        <p>
          These suppliers keep or process information for us. Each works under a contract
          that protects it.
        </p>
        <Points>
          <li>
            <strong>Vercel</strong> runs the website, in the United States. Photos and
            documents are stored in its Cape Town store, and pass through the United
            States on the way in and out.
          </li>
          <li>
            <strong>Supabase</strong> keeps the database, in{" "}
            <Fact name="databaseRegion" label="country" />.
          </li>
          <li>
            <strong>AI suppliers</strong>, through Vercel, receive what you ask Bona AI,
            and the job text when a school or reviewer asks it for help. Not your name,
            email address or photos.
          </li>
          <li>
            <strong>ElevenLabs</strong>, in the United States, receives what you say when
            you choose to speak instead of type.
          </li>
          <li>
            <strong>Amazon Web Services</strong> sends our emails, once email is switched
            on: your address and the message.
          </li>
        </Points>
        <p>
          By using BonaWork you agree that your information may be kept and processed in
          these countries.
        </p>
        <p>
          Nothing about a repair at a real school is written to a public blockchain. The
          walk-through uses one, with made-up repairs.
        </p>
      </Section>

      <Section title="How long we keep it">
        <p>
          This has not been decided yet. Until it is, nothing is deleted automatically.
          You can ask us to delete your information at any time.
        </p>
      </Section>

      <Section title="What you can ask for">
        <Points>
          <li>To see the information we hold about you.</li>
          <li>To correct it.</li>
          <li>
            To delete it. The history of a repair stays, under your label instead of your
            name. We cannot delete your account while a repair still depends on you.
          </li>
        </Points>
        <p>
          With an account, ask on{" "}
          <Link href="/account" className={link}>
            your account page
          </Link>
          . Without one, write to the Information Officer above. We aim to answer within
          30 days.
        </p>
        <p>
          If you are unhappy with our answer, you can complain to the Information
          Regulator of South Africa. How to ask for records is in our{" "}
          <Link href="/paia" className={link}>
            PAIA manual
          </Link>
          .
        </p>
      </Section>

      <p>
        See also the{" "}
        <Link href="/terms" className={link}>
          terms of use
        </Link>
        .
      </p>
    </DraftPage>
  );
}
