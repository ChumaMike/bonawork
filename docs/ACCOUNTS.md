# Accounts and invites

Two ways in.

- **An invite.** An operator makes a one-time invite link and sends it
  (WhatsApp, email); the person opens it, picks a password and gets the role
  the invite names. A school can invite its contractors and colleagues at its
  own school; an organisation's administrator, colleagues in it. Only an
  operator's invite is approved at once.
- **Signing up** at `/sign-up`, as a school, funder, contractor or reviewer,
  for people aged 18 or older. The account can sign in at once but waits, in no
  school and no organisation, with a request saying which it claims (an EMIS
  number, an organisation's name). On the People page the operator checks who
  they are, for example by phoning the school, and approves. Approval puts them
  in the school (it must already be on BonaWork), or in the organisation: a new
  one is made with them as its administrator, an existing one takes them as a
  member. Five sign-ups an hour, twenty a day, from one network address.

Parents and the community need no account: they report without one. The platform sends email only once it is switched on
(`docs/RUNBOOK.md`).

## The first operator

Run once per deployment, with the deployment's `CRON_SECRET`:

```bash
curl -X POST -H "x-cron-secret: $CRON_SECRET" -H "content-type: application/json" \
  -d '{"email":"you@example.org"}' https://<site>/api/operator/bootstrap
```

It returns an invite link that works for one hour and only for the email
address you gave. Open it, make the account with that address, and you land on
`/operator`. The route stops working once an operator exists; after that,
operators invite each other from the operator page.

An operator has the district official role: they read every repair and its
record, and cannot fund, claim or verify.

## What an operator does

The operator's work is in four places, in the rail on a wide screen and the
bar on a phone: **Repairs** (`/operator`), **People** (`/operator/people`),
**Schools and organisations** (`/operator/places`) and **Activity**
(`/operator/activity`). Repairs and People show a count of what is waiting.

- **Assign a reviewer** to each real repair, and change the assignment. A
  reviewer attached to the repair's school is refused.
- **Decide an objection** a school raised against a signed check: send it
  back to the reviewer or return its money to the funder. See
  `docs/DISPUTES.md`.
- **Invite someone:** choose the role (school admin, funder, contractor,
  reviewer, district official, community reporter), the school where it applies,
  and optionally the one email address allowed to use the link. The link is
  shown once, works once and lasts 7 days. Only its hash is stored.
- **Cancel** an invite that has not been used.
- **Suspend** or restore an account. A suspended account is signed out on its
  next request.
- **Reset link:** a one-time link (24 hours) that lets someone choose a new
  password.

A real school admin can also invite contractors for their own repairs from
the school page; that account then waits for an operator's approval. A test
account can never make an invite.

## Sign-in rules

- Passwords need at least 10 characters and are stored as scrypt hashes.
- Five wrong passwords in a row lock an account for 15 minutes. The reply to
  a failed sign-in is the same for an unknown address, a wrong password and a
  locked account, so it never says which accounts exist.
- Google sign-in is on only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
  are set. It signs in the account that already uses that Google address, or
  makes one from an invite. Without an invite, a new Google address gets nothing.

## Who is on a repair

A role alone never lets an account touch a repair's money. Each repair has
three seats (`case_parties`):

- **Funder:** the first funder to lock money for the repair. With the test
  key the seat is taken once the money is locked. With a wallet it is taken
  when the funder starts, because that step already ties the escrow to their
  wallet.
- **Contractor:** named by the repair's own school
  (`POST /api/issues/:id/parties`), changeable until money is locked.
- **Reviewer:** assigned by an operator (`POST /api/operator/repairs`), never
  one attached to the repair's school. On a walk-through repair the test
  reviewer takes the seat when they start the check.

The fund, claim and verify routes refuse anyone who does not hold the seat, and
so does the older verify-or-dispute route (`POST /api/issues/:id/verification`)
on a real repair. Once money is locked, the job and its prices cannot change.

## The walk-through beside real work

The walk-through stays on a live site so visitors can try the product. It
runs at sample schools (`institutions.sample`) with test accounts (addresses
ending `.demo`), and a wall keeps it apart from real work:

- A signed-in account reads and acts only inside its own world: test accounts
  on sample schools' repairs, real accounts on real schools' repairs. Every
  route that takes a signed-in person to one repair checks this
  (`requireWorld`), and so does the route that serves private evidence files.
- A test account cannot make an invite, so the walk-through can never produce
  a real account.
- A real school cannot name a test contractor, and nobody can be invited into
  a sample school.
- A real account's lists never show sample schools' repairs.
- The test-data reset (`POST /api/demo/reset`) refuses to run once a real
  account or a real school exists, because it truncates every table.

On a production build the test accounts have no password unless
`DEMO_ACCOUNT_PASSWORD` is set, so they are reachable only through the
walk-through's one-click buttons, which is what they are for.

## Paid calls

Bona AI, voice and price lookups cost money per call. They need a signed-in
account or a browser inside the walk-through, and each call is counted per day
in the `paid_calls` table: 100 for one real account, 150 for one network
address in the walk-through, 2000 for the whole deployment. Change them with
the `BONAWORK_PAID_CALLS_*` variables in `.env.example`. Past the limit the
route answers 429.

## Real repairs on each role's page

A real account (made from an invite) no longer sees the walk-through on
`/school`, `/fund`, `/jobs` and `/checks`. It sees its own repairs
(`GET /api/repairs/mine`), split into "Waiting for you" and the rest:

- **School:** every repair at its own school. It can open a repair, name the
  contractor and make contractor invite links from the same page.
- **Funder:** the repairs it funds, and priced repairs with no funder yet.
- **Contractor:** the repairs a school named it on.
- **Reviewer:** the repairs an operator assigned to it.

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

## Approval

An invite from an operator is the approval: the account can work as soon as it
is made. An invite from anyone else (a school inviting a contractor, an
organisation's administrator inviting a colleague) makes an account that
**waits**. It can sign in and read its notifications. It cannot be named on a
repair, take a seat, add evidence or invite anyone until an operator approves
it on `/operator`. The operators get a notification when an account is
waiting, and the person gets one when it is approved.

Every account that existed before approvals were added counts as approved.
The walk-through's test accounts are not part of approval.

## Organisations

A funder, a contracting firm or a reviewing body with more than one person is
an organisation (`organisations`; a school is an institution). An operator
adds it and invites its first administrator. The administrator:

- sees everyone in their own organisation, with email addresses;
- invites colleagues into it, in the role the organisation holds;
- cannot invite into another organisation, in another role, or make another
  administrator or an operator.

A member who is not the administrator sees themselves and who the
administrators are.

Belonging to an organisation gives **no** access to any repair. A person works
on a repair only through their own seat on it, so a colleague cannot open a
repair another colleague funds, builds or reviews. There is a test for this.

Because organisations have a kind, a reviewer and a contractor cannot be in the
same one. Whether a reviewing body is truly independent of a contractor is
still the operator's judgement when assigning a reviewer.

## Sessions

- A session lasts 7 days and is a signed cookie. It carries the account's
  session number (`users.session_version`).
- Raising that number signs the account out everywhere. It is raised by a
  password reset, by a suspension, by "Sign out everywhere" on `/account`, and
  by an operator's "Sign out everywhere" for an account.
- Restoring a suspended account does not bring an old session back.
- Recovery is by a reset link an operator makes (24 hours, works once). There
  is no self-service reset, because the platform sends no email yet.

## The activity record

`admin_audit` holds what operators and administrators did: invites made and
cancelled, accounts approved, suspended, restored and signed out, reset links
made, schools and organisations added, reviewers assigned, objections decided
and funding cancelled. Operators read it at the bottom of `/operator`
(`GET /api/operator/audit`). There is no route that changes or deletes an
entry. An entry names an account by its public label and never holds a
password, a token or a link.

## What each person gives BonaWork

| Who                          | What is asked for                                | Why                                                                                 |
| ---------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Everyone with an account     | Full name, email address, a password             | To sign in, and so the operator and the person's own organisation know who they are |
| School admin                 | Their school                                     | They act only for that school                                                       |
| Reviewer                     | A school they are attached to, if any            | So they are never given that school's repairs                                       |
| Funder, contractor, reviewer | Their organisation, if any                       | So the operator knows who they work for                                             |
| Community reporter           | Nothing: a report can be made without an account |                                                                                     |

Not asked for, and not to be added without an approved purpose and policy: ID
numbers or documents, home addresses, phone numbers, bank details, company
registration documents, photographs of people.

Other people on a repair see a public label ("Contractor C-7FE7"), not the
name. The operator and the person's own organisation administrator see the
name and email address.
