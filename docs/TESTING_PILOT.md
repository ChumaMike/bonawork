# Testing the pilot build

Three layers, cheapest first.

## 1. `pnpm check`

Lint, types and the unit tests. Runs with no network and no keys. The rules
that keep people in their own seat are in `src/server/security/doors.test.ts`,
one test for each door that was once open:

- the wall between the walk-through and real work, on every per-repair route,
  the evidence file route and the older verify-or-dispute route;
- no invites from test accounts;
- paid routes (Bona AI, voice, price lookups) need sign-in and stop at a daily
  limit;
- test accounts have no password on a production build;
- sign-in gives one reply whether or not the account exists or is locked;
- the first operator's invite is tied to an email address for one hour;
- a funder is seated only once the money is locked, a reviewer only when an
  operator assigns them;
- prices cannot change after money is locked;
- start-up migrations apply once when several instances start together.

Do not run it while a local server is using the same machine heavily: the
database tests time out.

## 2. `pnpm e2e:pilot`

Journeys against a local production build on an empty database. Real schools are
paid for by bank transfer, so run them twice, each time with a new database:

| Run    | Server                                                  | Test                            | What runs                                               |
| ------ | ------------------------------------------------------- | ------------------------------- | ------------------------------------------------------- |
| Bank   | no Solana keys                                          | (default)                       | bank, accounts, widths                                  |
| Escrow | devnet keys, `BONAWORK_REAL_SCHOOL_MODE=escrow_sandbox` | `PILOT_PAYMENTS=escrow_sandbox` | real-repair, exceptions, walk-through, accounts, widths |

- `e2e/pilot/bank.spec.ts`: a signed-out person reports from a phone while the
  connection drops twice; an operator approves the wording; quote, commitment,
  both checks, both payments and the printed report. Then an objection, a
  payment that never arrives, the wrong person at each step, and repeated
  requests.
- `e2e/pilot/accounts.spec.ts`: in the browser, the operator adds an
  organisation and invites its administrator; the administrator invites a
  colleague, whose account waits and cannot fund a repair; the operator
  approves it; the colleague signs out everywhere. No Solana step, so it takes
  seconds.
- `e2e/pilot/real-repair.spec.ts`: first operator, new school, four invited
  accounts, money locked, reviewer assigned by the operator, both checks signed
  and released, ending "independently verified". It also checks the refusals
  on the way (wrong role, signed out, unassigned reviewer, changed prices,
  Check 2 before the school confirms).
- `e2e/pilot/exceptions.spec.ts`: funding that is started and never completed
  is cancelled and another funder steps in; the reviewer does not approve a
  check and the contractor asks again; the school objects to a signed check in
  the browser and the operator sends it back; the school objects to Check 2 and
  the operator, in the browser, returns its money to the funder.
- `e2e/pilot/walk-through.spec.ts`: the walk-through on a sample school, end
  to end, switching between the test people.

GitHub runs the bank run on every push and keeps its screenshots for a week
(`pilot-screens`). To run either one yourself:

```bash
pnpm build
# In one terminal: a new empty database, the devnet keys, and a CRON_SECRET.
PGLITE_DATA_DIR=<new empty folder> AUTH_SECRET=<32+ random characters> \
CRON_SECRET=<any random value> BONAWORK_ADMIN_KEY=... (and the other keys) \
BONAWORK_PILOT_CHALLENGE_SECONDS=60 BONAWORK_FUNDING_SECONDS=60 \
npx next start -p 3000
# In another:
PILOT_CRON_SECRET=<the same CRON_SECRET> pnpm e2e:pilot
```

Rules for this test:

- It refuses any address that is not `localhost`.
- It needs a new database each time (the first-operator route works once).
- The server must run with the two short times above. With the pilot's real
  times (48 hours, one day) a release or a cancellation cannot be waited for.
- It uses devnet test rand only. Nothing in it is real money.
- It goes through the application's routes only. It never edits the database
  or clears the ledger queue to get a step to pass.
- Set `PILOT_SHOTS_DIR` to save screenshots of the operator page at 360 and
  1280 px.

`pnpm dev` is not used: on some machines the development server reloads
dynamic pages in a loop.

## 3. `pnpm e2e`

The older browser suite (fixtures, `pnpm dev`). It was written before the
28 November redesign and most of it fails for that reason. It is kept until
each journey in it has been rewritten against the current screens or retired.

## Checking the widths

`e2e/pilot/widths.spec.ts` opens the operator's pages, `/account` and
`/notifications` at 320, 360, 390, 768, 1024, 1280 and 1440 px and checks three
things at each: nothing scrolls sideways, exactly one of the rail and the bar
shows, and no link or button is shorter than 40 px. It runs with the other
journeys and needs no Solana step.
