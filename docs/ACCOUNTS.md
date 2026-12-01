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

## Test accounts

The walk-through's test accounts (addresses ending `.demo`) still exist and
still share one password. They are for the walk-through only. Before real
people use a deployment, set `DEMO_ACCOUNT_PASSWORD` to a private value or
turn the walk-through off with `BONAWORK_DEMO_MODE=off`.
