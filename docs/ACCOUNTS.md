# Accounts and invites

Nobody signs themselves up. An operator makes a one-time invite link and sends
it (WhatsApp, email); the person opens it, picks a password and gets the role
the invite names. The platform sends no email yet.

## The first operator

Run once per deployment, with the deployment's `CRON_SECRET`:

```bash
curl -X POST -H "x-cron-secret: $CRON_SECRET" https://<site>/api/operator/bootstrap
```

It returns an invite link. Open it, make the account, and you land on
`/operator`. The route stops working once an operator exists; after that,
operators invite each other from the operator page.

An operator has the district official role: they read every repair and its
record, and cannot fund, claim or verify.

## What an operator does at `/operator`

- **Invite someone:** choose the role (school admin, funder, contractor,
  reviewer, district official, community reporter), the school where it applies,
  and optionally the one email address allowed to use the link. The link is
  shown once, works once and lasts 7 days. Only its hash is stored.
- **Cancel** an invite that has not been used.
- **Suspend** or restore an account. A suspended account is signed out on its
  next request.
- **Reset link:** a one-time link (24 hours) that lets someone choose a new
  password.

A school admin can also invite contractors for their own repairs through
`POST /api/invites` (no screen for this yet).

## Sign-in rules

- Passwords need at least 10 characters and are stored as scrypt hashes.
- Five wrong passwords in a row lock an account for 15 minutes.
- Google sign-in is on only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
  are set. It signs in the account that already uses that Google address, or
  makes one from an invite. Without an invite, a new Google address gets nothing.

## Who is on a repair

A role alone never lets an account touch a repair's money. Each repair has
three seats (`case_parties`):

- **Funder:** the first funder to lock money for the repair.
- **Contractor:** named by the repair's own school
  (`POST /api/issues/:id/parties`), changeable until money is locked.
- **Reviewer:** the first independent reviewer to start a check, never one
  attached to the repair's school.

The fund, claim and verify routes refuse anyone who does not hold the seat.

## The walk-through beside real work

The walk-through stays on a live site so visitors can try the product. It
runs at sample schools (`institutions.sample`) with test accounts (addresses
ending `.demo`), and a wall keeps it apart from real work:

- A test account can hold a seat only on a sample school's repair. A real
  account can hold a seat only on a real school's repair.
- A real school cannot name a test contractor, and nobody can be invited into
  a sample school.
- A real account's lists never show sample schools' repairs.
- The test-data reset (`POST /api/demo/reset`) refuses to run once a real
  account or a real school exists, because it truncates every table.

Before real people use a deployment, set `DEMO_ACCOUNT_PASSWORD` to a private
value. The test accounts are then reachable only through the walk-through's
one-click buttons, which is what they are for.

## Real repairs on each role's page

A real account (made from an invite) no longer sees the walk-through on
`/school`, `/fund`, `/jobs` and `/checks`. It sees its own repairs
(`GET /api/repairs/mine`), split into "Waiting for you" and the rest:

- **School:** every repair at its own school. It can open a repair, name the
  contractor and make contractor invite links from the same page.
- **Funder:** the repairs it funds, and priced repairs with no funder yet.
- **Contractor:** the repairs a school named it on.
- **Reviewer:** the repairs it checks, and ones waiting for a check with no
  reviewer yet, never at a school it is attached to.

Each row opens the repair's own page (`/issues/:id/escrow`), where the prices
are confirmed, the money is locked and the checks are asked for and signed.
Signed-out visitors and the test accounts still get the walk-through.

An operator adds a school at `/operator` before inviting its admin
(`POST /api/operator/schools`).

## The order of a real repair

1. The school opens the repair and names the contractor.
2. The school confirms the job and its prices on the repair's page. The
   report becomes "acknowledged".
3. A funder locks the money. The first funder to do so holds the funder seat.
4. The contractor asks for Check 1 (materials on site). A reviewer signs it,
   and after the waiting time anyone can release it.
5. The contractor asks for Check 2 (work done).
6. The school confirms the job is finished, in its own words. That is the
   school's repair claim; it is not proof.
7. The reviewer signs Check 2. The report becomes "verified".
8. After the waiting time anyone can release Check 2.

On a real repair the reviewer cannot sign Check 2 before step 6. The
walk-through keeps its own order.

This was run end to end on Solana devnet on 1 Dec 2026 with real accounts
(school admin, funder, contractor, reviewer) on a production build.
