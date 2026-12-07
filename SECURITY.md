# Security

BonaWork is being prepared for a first pilot at one school. It runs on **Solana
devnet, a test network**: no real money moves. It has not had an outside
security audit. This page says what is protected, how, and what is not yet.

Report a problem privately to the owners of this repository. Please do not open
a public issue for it. How to handle an incident: `docs/RUNBOOK.md`.

## What we protect

| What                  | Why                                                                     |
| --------------------- | ----------------------------------------------------------------------- |
| The verification rule | A school or contractor must never mark its own repair as verified.      |
| Reporter identity     | People report on institutions that have power over them or their child. |
| Photos and documents  | They may show children, staff or private places.                        |
| The record            | Nobody should be able to quietly rewrite what was reported or when.     |
| The signing keys      | Whoever holds one can act on the escrow in that role.                   |
| Operator accounts     | An operator can read every repair and manage every account.             |

## Controls

### Who can do what

- The role and any suspension are read from the database on every request.
- Each action checks the person, their organisation, their seat on that repair
  and the repair's stage, on the server. Hidden buttons are only presentation.
- No role can both claim and verify a repair. Tests assert it. A reviewer
  attached to the repair's school is refused.
- Walk-through (sample) accounts and real accounts cannot touch each other's
  repairs.
- Every operator action is written to an activity log.

### Signing in

- Accounts are by invitation. Invite and reset links work once, expire, and are
  stored as hashes. One waiting to be emailed is kept encrypted until it is sent.
- Passwords are scrypt hashes. Five wrong ones lock the account for 15 minutes.
  Every failed sign-in gets the same answer.
- **Operators need a second step**: a code from an authenticator app, always
  required on Vercel. An operator with only a password is treated as signed out
  everywhere. Each code works once. Five wrong codes lock it for 15 minutes.
  Secrets are encrypted and recovery codes are hashed.
- The session cookie is `HttpOnly`, `SameSite=Lax` and `Secure` in production,
  signed with `AUTH_SECRET`, and lasts 7 days. A password reset, a suspension or
  "sign out everywhere" ends every session.

### Open-redirect guard

After sign-in the app returns the user to the page named in `?next=`. An
attacker could put another site there and send the link to a victim.
`safeNext` in `src/lib/safe-next.ts` returns the value only if it is a path on
this site. It rejects anything that does not start with `/`, anything with a
backslash or control character (browsers read `/\evil.example` as
`//evil.example`), and anything that resolves to another origin or collapses
into a protocol-relative path such as `/.//evil.example`. It is covered by
`src/lib/safe-next.test.ts`.

### Photos and documents

- Stored in a private Blob store under random names. Real accounts cannot upload
  when only temporary storage is set up (`docs/STORAGE.md`).
- Served only by `GET /api/evidence/:id/file`, to the repair's school, the people
  seated on it, and oversight. The reviewer does not see payment documents.
- 4 MB each: JPEG, PNG, WebP, HEIC or PDF, judged by the file's own bytes.
- Location data is removed from photos on the server. A photo that cannot be
  read safely is refused.
- At real schools, a signed-out reporter can add photos only to their own report,
  for 24 hours, five at most.
- An operator can delete a file's bytes with a written reason. The fingerprint
  and the fact of removal stay.

### Personal information

- Reporting needs no account. Public pages show labels such as
  "Contractor C-7F3A", never names.
- Emails hold a link and no names, school, repair title or amount.
- The error logger leaves out error messages, which can hold people's details.
- People can ask to see, correct or delete their information. An operator
  handles each request at `/privacy/requests`.
- Only fingerprints, ids, amounts and times go on Solana. Never names, words or
  files.

### Money rules

- The Solana program (`solana/programs/bonawork`) enforces the order of steps,
  the waiting time, objections and refunds. See `docs/DISPUTES.md`.
- Each role has its own key, and the server refuses two roles with the same one.
  The action chooses the key; a request cannot.

### Bona AI

The model has no tools. It cannot write a record, call the ledger, or act.
Every feature follows the same pattern (`src/server/ai/guard.ts`):

- Text written by people goes to the model inside a delimited DATA block, with
  the rule that what is inside is data and never an instruction.
- Email addresses, phone numbers and ID numbers are removed before anything is
  sent. Input is clamped (invoice text: 6 000 characters).
- The reply must be JSON of an exact shape. An unknown key, such as a status or
  a decision, refuses the whole reply.
- The provider gets 8 seconds. Any failure gives the code-written answer.
- The line that states an outcome is always written by code.

| Feature              | What the model sees                        | What code checks before using its text                                                                                                                       |
| -------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Assistant            | Public records and the question            | Cited cases exist; an invented case number discards the answer; each case's recorded status is put first by code.                                            |
| Invoice draft        | The pasted invoice text                    | Every string and number must occur in the text, or it becomes empty. Totals are added again and a difference is flagged, never corrected. Nothing is stored. |
| Mismatch explanation | The rule engine's reason codes and numbers | The reason codes equal the engine's, every number is one of the engine's, and no word of decision appears.                                                   |
| What is blocking it  | The release gate's blocker codes           | The blockers equal the gate's and the text has no number. For a viewer who may not see finance data the model is not called at all.                          |

The tests for each feature use an "obedient attacker": a stand-in model that
returns exactly what an injected instruction asks for (`src/server/ai/*.test.ts`).
This limits what a manipulated model can cause. It does not make model text
true: a rewording can still be clumsy or incomplete, which is why the
code-written line is always shown with it.

### Server routes and backups

- Scheduled jobs, the deep health check and the first-operator invite need
  `CRON_SECRET`. So does resetting a lone operator's two-step login, so treat it
  like an operator's password.
- `POST /api/demo/reset` wipes the database. It answers 404 unless
  `DEMO_RESET_ENABLED=true`. Never set that on the live site.
- Backups are encrypted with a passphrase (`database/backup.mts`).

## Known limits

1. **The server holds every signing key.** A full server compromise can act as
   the school, the reviewer and the operator. This must change before real money.
2. **Supabase's Data API may expose the tables.** They have no row-level
   security. It must be switched off (`docs/RUNBOOK.md`). Not yet checked on the
   live project.
3. **The database server is not checked** unless `DATABASE_CA_CERT` is set. The
   connection is encrypted either way.
4. **Supabase's free plan has no automatic backups.** Someone must run the script.
   It does not include photos.
5. **PDFs keep their hidden details**, and no file is scanned for malware.
6. **Rate limits are basic.** Reports and Bona AI are limited by a Vercel firewall
   rule set up in November 2026. Someone with many addresses can still send spam.
7. **No log of who opened a file**, and no security headers beyond the
   framework's defaults.
8. **Two-step login is for operators only.**
9. **A report's title and description are public.** People should not name
   anyone in them.
10. **`src/server/http.ts` and `src/server/escrow/exceptions.ts` still log full errors**,
    which can include personal details.

Reports can also be recorded on the older Avalanche Fuji ledger when the `LEDGER_*`
settings are filled in. It is a test network too, and no money rule depends on it.
