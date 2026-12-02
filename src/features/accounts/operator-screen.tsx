"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { ApiError } from "@/data/errors";
import { useSession } from "@/data/session";
import type { SessionRole } from "@/data/types";
import {
  ROLE_DOES,
  ROLE_NAME,
  accountsApi,
  formatDay,
  type AccountSummary,
  type InviteSummary,
  ORGANISATION_KIND_NAME,
  ORGANISATION_ROLE,
  type LinkState,
  type MadeLink,
  type OrganisationKind,
  type OrganisationSummary,
} from "./api";
import { control } from "./form";
import { OperatorActivity, OperatorOrganisations } from "./operator-organisations";
import { OperatorRepairs } from "./operator-repairs";

/** The roles an operator invites, in the order a repair needs them. */
const INVITABLE: SessionRole[] = [
  "school_admin",
  "buyer",
  "supplier",
  "independent_reviewer",
  "district_official",
  "reporter",
];
const NEEDS_SCHOOL: SessionRole[] = ["school_admin"];
const MAY_HAVE_SCHOOL: SessionRole[] = ["school_admin", "independent_reviewer"];

const STATE_NAME: Record<LinkState, string> = {
  open: "Not used yet",
  used: "Used",
  expired: "Expired",
  revoked: "Cancelled",
};

/** "Operator" alone for a plain operator; otherwise the role, and operator when they are one. */
function roleName(person: { role: SessionRole; operator: boolean }): string {
  if (!person.operator) return ROLE_NAME[person.role];
  return person.role === "district_official"
    ? "Operator"
    : `${ROLE_NAME[person.role]} and operator`;
}

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Try again.";

/** `/operator`: assign reviewers, invite people and manage accounts. Operators only. */
export function OperatorScreen() {
  const { status, session } = useSession();

  if (status === "loading") {
    return (
      <div className="page-wrap py-10">
        <p role="status" className="text-muted">
          Loading…
        </p>
      </div>
    );
  }
  if (!session?.user.operator) {
    return (
      <div className="page-wrap flex max-w-[620px] flex-col gap-4 py-10 sm:py-14">
        <h1 className="text-[2rem] leading-tight font-bold tracking-[-0.04em]">
          This page is for BonaWork operators
        </h1>
        <p className="text-[1.05rem] leading-relaxed text-muted">
          Operators invite schools, funders, contractors and reviewers, and manage their
          accounts. Sign in with an operator account to use it.
        </p>
        <ButtonLink href="/sign-in" variant="secondary" className="self-start">
          Go to sign in
        </ButtonLink>
      </div>
    );
  }
  return <Operator />;
}

function Operator() {
  const [invites, setInvites] = useState<InviteSummary[] | null>(null);
  const [accounts, setAccounts] = useState<AccountSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [schoolsVersion, setSchoolsVersion] = useState(0);
  const [organisations, setOrganisations] = useState<OrganisationSummary[] | null>(null);
  /** Goes up after anything an operator does, so the activity list reads again. */
  const [activity, setActivity] = useState(0);

  useEffect(() => {
    accountsApi
      .organisations()
      .then(setOrganisations)
      .catch(() => setOrganisations([]));
  }, []);

  const load = useCallback(
    () => Promise.all([accountsApi.invites(), accountsApi.accounts()]),
    [],
  );

  /** After an invite is made: read both lists again. */
  const reload = useCallback(async () => {
    try {
      const [nextInvites, nextAccounts] = await load();
      setInvites(nextInvites);
      setAccounts(nextAccounts);
      setError(null);
    } catch (caught) {
      setError(messageOf(caught));
    }
  }, [load]);

  useEffect(() => {
    let live = true;
    load()
      .then(([nextInvites, nextAccounts]) => {
        if (!live) return;
        setInvites(nextInvites);
        setAccounts(nextAccounts);
      })
      .catch((caught: unknown) => {
        if (live) setError(messageOf(caught));
      });
    return () => {
      live = false;
    };
  }, [load]);

  return (
    <div className="page-wrap flex flex-col gap-12 py-10 sm:py-14">
      <header className="flex max-w-[680px] flex-col gap-3">
        <h1 className="text-[2.25rem] leading-none font-bold tracking-[-0.045em] sm:text-5xl">
          Repairs, people and accounts
        </h1>
        <p className="text-[1.1rem] leading-relaxed text-muted">
          Nobody signs themselves up. You make an invite link, send it yourself by
          WhatsApp or email, and the person makes their account from it.
        </p>
      </header>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      <OperatorRepairs />
      <AddSchool onAdded={() => setSchoolsVersion((n) => n + 1)} />
      <OperatorOrganisations
        organisations={organisations}
        onChange={(next) => {
          setOrganisations(next);
          setActivity((n) => n + 1);
        }}
      />
      <InviteForm
        onMade={async () => {
          await reload();
          setActivity((n) => n + 1);
        }}
        schoolsVersion={schoolsVersion}
        organisations={organisations ?? []}
      />
      <Invites invites={invites} onChange={setInvites} />
      <Accounts
        accounts={accounts}
        onChange={(next) => {
          setAccounts(next);
          setActivity((n) => n + 1);
        }}
      />
      <OperatorActivity version={activity} />
    </div>
  );
}

function SectionTitle({ id, children }: { id: string; children: string }) {
  return (
    <h2 id={id} className="text-[1.5rem] font-semibold tracking-[-0.02em]">
      {children}
    </h2>
  );
}

/** A link shown once, with a button to copy it. */
function OneTimeLink({ link, what }: { link: MadeLink; what: string }) {
  return (
    <div
      className="flex flex-col gap-2 rounded-xl border-2 border-brand bg-brand-soft p-4"
      data-testid="one-time-link"
    >
      <p className="font-semibold">
        Send this {what} to the person now. It is not shown again.
      </p>
      <p className="font-mono text-sm break-all">{link.url}</p>
      <div className="flex flex-wrap items-center gap-3">
        <CopyButton value={link.url} label={what} className="bg-surface" />
        <span className="text-sm text-muted">
          Works once. Ends {formatDay(link.expiresAt)}.
        </span>
      </div>
    </div>
  );
}

const PROVINCE_NAME: [string, string][] = [
  ["eastern_cape", "Eastern Cape"],
  ["free_state", "Free State"],
  ["gauteng", "Gauteng"],
  ["kwazulu_natal", "KwaZulu-Natal"],
  ["limpopo", "Limpopo"],
  ["mpumalanga", "Mpumalanga"],
  ["northern_cape", "Northern Cape"],
  ["north_west", "North West"],
  ["western_cape", "Western Cape"],
];

/** A school must exist before its administrator can be invited. */
function AddSchool({ onAdded }: { onAdded: () => void }) {
  const [name, setName] = useState("");
  const [town, setTown] = useState("");
  const [district, setDistrict] = useState("");
  const [province, setProvince] = useState("gauteng");
  const [phase, setPhase] = useState("primary");
  const [externalRef, setExternalRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 3) return setError("Type the school's full name.");
    if (town.trim().length < 2) return setError("Type the town or township.");
    if (district.trim().length < 2) return setError("Type the education district.");
    setBusy(true);
    setError(null);
    setAdded(null);
    try {
      const school = await accountsApi.addSchool({
        name,
        town,
        district,
        province,
        phase,
        externalRef: externalRef.trim() || null,
      });
      setAdded(school.name);
      setName("");
      setTown("");
      setDistrict("");
      setExternalRef("");
      onAdded();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="school-title" className="flex flex-col gap-4">
      <SectionTitle id="school-title">Add a school</SectionTitle>
      <form
        onSubmit={submit}
        noValidate
        className="grid max-w-[760px] gap-4 rounded-[18px] border border-line bg-surface p-6 sm:grid-cols-2"
      >
        <label className="flex flex-col gap-1.5 font-medium sm:col-span-2">
          School name
          <input
            className={control}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
          />
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Town or township
          <input
            className={control}
            value={town}
            onChange={(e) => setTown(e.target.value)}
            maxLength={80}
          />
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Education district
          <input
            className={control}
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
            maxLength={120}
          />
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Province
          <select
            className={control}
            value={province}
            onChange={(e) => setProvince(e.target.value)}
          >
            {PROVINCE_NAME.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Phase
          <select
            className={control}
            value={phase}
            onChange={(e) => setPhase(e.target.value)}
          >
            <option value="primary">Primary</option>
            <option value="secondary">Secondary</option>
            <option value="combined">Combined</option>
            <option value="special">Special</option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5 font-medium sm:col-span-2">
          EMIS number (optional)
          <input
            className={control}
            value={externalRef}
            onChange={(e) => setExternalRef(e.target.value)}
            maxLength={40}
          />
          <span className="text-sm font-normal text-muted">
            The school&apos;s number at the education department. It stops the same school
            being added twice.
          </span>
        </label>
        {error ? (
          <p role="alert" className="text-sm font-medium text-danger sm:col-span-2">
            {error}
          </p>
        ) : null}
        {added ? (
          <p role="status" className="text-sm font-medium sm:col-span-2">
            {added} is added. Invite its school admin below.
          </p>
        ) : null}
        <Button
          type="submit"
          variant="secondary"
          loading={busy}
          className="self-start sm:col-span-2"
        >
          Add school
        </Button>
      </form>
    </section>
  );
}

function InviteForm({
  onMade,
  schoolsVersion,
  organisations,
}: {
  onMade: () => Promise<void>;
  /** Changes when a school is added, so the list is read again. */
  schoolsVersion: number;
  organisations: OrganisationSummary[];
}) {
  const [role, setRole] = useState<SessionRole>("school_admin");
  const [institutionId, setInstitutionId] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [operator, setOperator] = useState(false);
  const [organisationId, setOrganisationId] = useState("");
  const [orgAdmin, setOrgAdmin] = useState(false);
  const [schools, setSchools] = useState<{ id: string; name: string; town: string }[]>(
    [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<MadeLink | null>(null);

  useEffect(() => {
    accountsApi
      .schools()
      .then(setSchools)
      .catch(() => setSchools([]));
  }, [schoolsVersion]);

  const showSchool = MAY_HAVE_SCHOOL.includes(role);
  // The organisations this role can belong to.
  const fitting = organisations.filter((o) => ORGANISATION_ROLE[o.kind] === role);
  const chosen = fitting.find((o) => o.id === organisationId) ?? null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (NEEDS_SCHOOL.includes(role) && !institutionId)
      return setError("Choose the school this person works at.");
    setBusy(true);
    setError(null);
    setMade(null);
    try {
      const link = await accountsApi.createInvite({
        role,
        institutionId: showSchool && institutionId ? institutionId : null,
        email,
        note,
        operator,
        organisationId: chosen?.id ?? null,
        orgAdmin: chosen ? orgAdmin : false,
      });
      setMade(link);
      setOrgAdmin(false);
      setEmail("");
      setNote("");
      setOperator(false);
      await onMade();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="invite-title" className="flex flex-col gap-4">
      <SectionTitle id="invite-title">Invite someone</SectionTitle>
      <form
        onSubmit={submit}
        noValidate
        className="grid max-w-[760px] gap-4 rounded-[18px] border border-line bg-surface p-6 sm:grid-cols-2"
      >
        <label className="flex flex-col gap-1.5 font-medium sm:col-span-2">
          They will be a
          <select
            className={control}
            value={role}
            onChange={(e) => setRole(e.target.value as SessionRole)}
          >
            {INVITABLE.map((r) => (
              <option key={r} value={r}>
                {ROLE_NAME[r]}
              </option>
            ))}
          </select>
          <span className="text-sm font-normal text-muted">{ROLE_DOES[role]}</span>
        </label>
        {showSchool ? (
          <label className="flex flex-col gap-1.5 font-medium sm:col-span-2">
            {role === "independent_reviewer"
              ? "School they are attached to, if any"
              : "School"}
            <select
              className={control}
              value={institutionId}
              onChange={(e) => setInstitutionId(e.target.value)}
            >
              <option value="">
                {role === "independent_reviewer" ? "None" : "Choose a school"}
              </option>
              {schools.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}, {s.town}
                </option>
              ))}
            </select>
            {role === "independent_reviewer" ? (
              <span className="text-sm font-normal text-muted">
                A reviewer can never check a repair at a school they are attached to.
              </span>
            ) : null}
          </label>
        ) : null}
        {fitting.length > 0 ? (
          <div className="flex flex-col gap-3 sm:col-span-2">
            <label className="flex flex-col gap-1.5 font-medium">
              Organisation, if they work for one
              <select
                className={control}
                value={chosen?.id ?? ""}
                onChange={(e) => setOrganisationId(e.target.value)}
              >
                <option value="">None: they work for themselves</option>
                {fitting.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({ORGANISATION_KIND_NAME[o.kind as OrganisationKind]})
                  </option>
                ))}
              </select>
            </label>
            {chosen ? (
              <label className="flex items-center gap-3 font-medium">
                <input
                  type="checkbox"
                  checked={orgAdmin}
                  onChange={(e) => setOrgAdmin(e.target.checked)}
                  className="size-5"
                />
                Make them {chosen.name}&apos;s administrator
              </label>
            ) : null}
          </div>
        ) : null}
        <label className="flex flex-col gap-1.5 font-medium">
          Their email (optional)
          <input
            className={control}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@example.co.za"
            autoComplete="off"
          />
          <span className="text-sm font-normal text-muted">
            If you fill this in, only that address can use the link.
          </span>
        </label>
        <label className="flex flex-col gap-1.5 font-medium">
          Note for yourself (optional)
          <input
            className={control}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Mr Dube, plumber"
            maxLength={200}
          />
        </label>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <label className="flex items-center gap-3 font-medium">
            <input
              type="checkbox"
              checked={operator}
              onChange={(e) => setOperator(e.target.checked)}
              className="size-5"
            />
            Also make them an operator
          </label>
          <p className="text-sm text-muted">
            They will be able to invite people and suspend accounts, like you.
          </p>
        </div>
        {error ? (
          <p role="alert" className="text-sm font-medium text-danger sm:col-span-2">
            {error}
          </p>
        ) : null}
        <Button type="submit" loading={busy} className="self-start sm:col-span-2">
          Make invite link
        </Button>
      </form>
      {made ? (
        <div className="max-w-[760px]">
          <OneTimeLink link={made} what="invite link" />
        </div>
      ) : null}
    </section>
  );
}

function Invites({
  invites,
  onChange,
}: {
  invites: InviteSummary[] | null;
  onChange: (next: InviteSummary[]) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  async function cancel(id: string) {
    setBusy(id);
    try {
      onChange(await accountsApi.cancelInvite(id));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="invites-title" className="flex flex-col gap-4">
      <SectionTitle id="invites-title">Invites</SectionTitle>
      {invites === null ? (
        <p role="status" className="text-muted">
          Loading…
        </p>
      ) : invites.length === 0 ? (
        <p className="text-muted">No invites yet.</p>
      ) : (
        <ul className="border-t border-line" data-testid="invite-list">
          {invites.map((invite) => (
            <li
              key={invite.id}
              className="grid gap-x-5 gap-y-1 border-b border-line px-1 py-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] sm:items-center"
            >
              <span>
                <span className="block font-semibold">
                  {roleName(invite)}
                  {invite.school ? `, ${invite.school}` : ""}
                </span>
                <span className="text-sm text-muted">
                  {[invite.note, invite.email].filter(Boolean).join(" · ") || "No note"}
                </span>
              </span>
              <span className="text-sm text-muted">
                {STATE_NAME[invite.state]}
                {invite.state === "open"
                  ? `. Ends ${formatDay(invite.expiresAt)}`
                  : `. Made ${formatDay(invite.createdAt)}`}
              </span>
              {invite.state === "open" ? (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busy === invite.id}
                  onClick={() => void cancel(invite.id)}
                >
                  Cancel invite
                </Button>
              ) : (
                <span />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Accounts({
  accounts,
  onChange,
}: {
  accounts: AccountSummary[] | null;
  onChange: (next: AccountSummary[]) => void;
}) {
  const { session } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reset, setReset] = useState<{ userId: string; link: MadeLink } | null>(null);
  const [showTest, setShowTest] = useState(false);

  async function suspend(account: AccountSummary) {
    setBusy(account.id);
    setError(null);
    try {
      onChange(await accountsApi.setSuspended(account.id, !account.suspended));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  }

  /** Approve, or sign out everywhere: both return the list again. */
  async function act(account: AccountSummary, run: () => Promise<AccountSummary[]>) {
    setBusy(account.id);
    setError(null);
    try {
      onChange(await run());
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  }

  async function resetLink(account: AccountSummary) {
    setBusy(account.id);
    setError(null);
    try {
      setReset({ userId: account.id, link: await accountsApi.resetLink(account.id) });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  }

  const isTest = (a: AccountSummary) => a.email.endsWith(".demo");
  const shown = accounts?.filter((a) => showTest || !isTest(a)) ?? null;
  const testCount = accounts?.filter(isTest).length ?? 0;

  return (
    <section aria-labelledby="accounts-title" className="flex flex-col gap-4">
      <SectionTitle id="accounts-title">Accounts</SectionTitle>
      {error ? (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      ) : null}
      {shown === null ? (
        <p role="status" className="text-muted">
          Loading…
        </p>
      ) : (
        <>
          {shown.length === 0 ? (
            <p className="text-muted">
              No real accounts yet. Invite the first person above.
            </p>
          ) : (
            <ul className="border-t border-line" data-testid="account-list">
              {shown.map((account) => (
                <li key={account.id} className="border-b border-line px-1 py-4">
                  <div className="grid gap-x-5 gap-y-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] sm:items-center">
                    <span>
                      <span className="block font-semibold">
                        {account.displayName}
                        {account.id === session?.user.id ? " (you)" : ""}
                      </span>
                      <span className="text-sm break-all text-muted">
                        {account.email}
                      </span>
                    </span>
                    <span className="text-sm text-muted">
                      {roleName(account)}
                      {account.school ? `, ${account.school}` : ""}
                      {account.organisation
                        ? `, ${account.organisation}${account.orgAdmin ? " (administrator)" : ""}`
                        : ""}
                      {account.pending ? (
                        <strong className="block font-semibold text-ink">
                          Waiting for your approval
                        </strong>
                      ) : null}
                      {account.suspended ? (
                        <strong className="block font-semibold text-danger">
                          Suspended
                        </strong>
                      ) : null}
                    </span>
                    <span className="flex flex-wrap gap-2">
                      {account.pending ? (
                        <Button
                          size="sm"
                          disabled={busy !== null}
                          onClick={() =>
                            void act(account, () => accountsApi.approve(account.id))
                          }
                        >
                          Approve
                        </Button>
                      ) : null}
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => void resetLink(account)}
                      >
                        Reset link
                      </Button>
                      {account.id === session?.user.id ? null : (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy !== null}
                          onClick={() =>
                            void act(account, () => accountsApi.signOut(account.id))
                          }
                        >
                          Sign out everywhere
                        </Button>
                      )}
                      {account.id === session?.user.id ? null : (
                        <Button
                          variant={account.suspended ? "secondary" : "danger"}
                          size="sm"
                          disabled={busy !== null}
                          onClick={() => void suspend(account)}
                        >
                          {account.suspended ? "Restore" : "Suspend"}
                        </Button>
                      )}
                    </span>
                  </div>
                  {reset?.userId === account.id ? (
                    <div className="mt-3 max-w-[760px]">
                      <OneTimeLink link={reset.link} what="password reset link" />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {testCount > 0 ? (
            <label className="flex items-center gap-3 text-sm text-muted">
              <input
                type="checkbox"
                checked={showTest}
                onChange={(e) => setShowTest(e.target.checked)}
                className="size-5"
              />
              Show the {testCount} test accounts used by the walk-through
            </label>
          ) : null}
        </>
      )}
    </section>
  );
}
