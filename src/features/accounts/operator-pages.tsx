"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError } from "@/data/errors";
import {
  accountsApi,
  type AccountSummary,
  type InviteSummary,
  type OrganisationSummary,
} from "./api";
import { OperatorActivity, OperatorOrganisations } from "./operator-organisations";
import { OperatorRepairs } from "./operator-repairs";
import {
  Accounts,
  AddSchool,
  InviteForm,
  Invites,
  OperatorGate,
  OperatorHeading,
} from "./operator-screen";

const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong. Try again.";

const page = "page-wrap flex flex-col gap-12 py-10 sm:py-14";

/** `/operator`: the repairs, opening on the ones that need an operator. */
export function OperatorRepairsPage() {
  return (
    <OperatorGate>
      <div className={page}>
        <OperatorHeading
          title="Repairs"
          lead="You assign the reviewer for each repair and decide a school's objection to a signed check. Neither can be done by someone who has a part in the repair."
        />
        <OperatorRepairs />
      </div>
    </OperatorGate>
  );
}

/** `/operator/people`: accounts to approve, inviting, the invites made, every account. */
export function OperatorPeoplePage() {
  const [invites, setInvites] = useState<InviteSummary[] | null>(null);
  const [accounts, setAccounts] = useState<AccountSummary[] | null>(null);
  const [organisations, setOrganisations] = useState<OrganisationSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () => Promise.all([accountsApi.invites(), accountsApi.accounts()]),
    [],
  );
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
    accountsApi
      .organisations()
      .then((next) => {
        if (live) setOrganisations(next);
      })
      .catch(() => {
        // The invite form works without organisations.
      });
    return () => {
      live = false;
    };
  }, [load]);

  return (
    <OperatorGate>
      <div className={page}>
        <OperatorHeading
          title="People"
          lead="Nobody signs themselves up. You make an invite link, send it yourself by WhatsApp or email, and the person makes their account from it. An account someone else invited waits here for your approval."
        />
        {error ? (
          <p role="alert" className="font-medium text-danger">
            {error}
          </p>
        ) : null}
        <Accounts accounts={accounts} onChange={setAccounts} />
        <InviteForm onMade={reload} schoolsVersion={0} organisations={organisations} />
        <Invites invites={invites} onChange={setInvites} />
      </div>
    </OperatorGate>
  );
}

/** `/operator/places`: the schools and organisations people belong to. */
export function OperatorPlacesPage() {
  const [organisations, setOrganisations] = useState<OrganisationSummary[] | null>(null);
  const [schools, setSchools] = useState<
    { id: string; name: string; town: string }[] | null
  >(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    accountsApi
      .organisations()
      .then((next) => {
        if (live) setOrganisations(next);
      })
      .catch(() => {
        if (live) setOrganisations([]);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    accountsApi
      .schools()
      .then((next) => {
        if (live) setSchools(next);
      })
      .catch(() => {
        if (live) setSchools([]);
      });
    return () => {
      live = false;
    };
  }, [version]);

  return (
    <OperatorGate>
      <div className={page}>
        <OperatorHeading
          title="Schools and organisations"
          lead="Add a school before you invite its administrator. Add an organisation when a funder, a contracting firm or a reviewing body has more than one person."
        />
        <div className="flex flex-col gap-4">
          <AddSchool onAdded={() => setVersion((n) => n + 1)} />
          {schools === null ? null : schools.length === 0 ? (
            <p className="text-muted">No schools yet.</p>
          ) : (
            <ul className="border-t border-line" data-testid="school-list">
              {schools.map((school) => (
                <li
                  key={school.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-1 border-b border-line px-1 py-3"
                >
                  <span className="font-semibold">{school.name}</span>
                  <span className="text-sm text-muted">{school.town}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <OperatorOrganisations
          organisations={organisations}
          onChange={setOrganisations}
        />
      </div>
    </OperatorGate>
  );
}

/** `/operator/activity`: what operators and administrators did. */
export function OperatorActivityPage() {
  return (
    <OperatorGate>
      <div className={page}>
        <OperatorHeading
          title="Activity"
          lead="Every invite, approval, suspension, assignment and decision, with who did it."
        />
        <OperatorActivity version={0} />
      </div>
    </OperatorGate>
  );
}
