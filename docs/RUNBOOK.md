# Running BonaWork

For the person who looks after the live site. `<site>` is its address.

## Every day: is it healthy?

Open `https://<site>/api/health`. `"status": "ok"` means the site and database
are up. `attention` lists what needs you:

| In `attention` | What it means                                             | What to do                                                          |
| -------------- | --------------------------------------------------------- | ------------------------------------------------------------------- |
| `storage`      | Uploads would be lost, or the storage test failed         | `docs/STORAGE.md`                                                   |
| `database`     | The live site is not using Postgres                       | Set `DATABASE_URL` in Vercel and deploy again                       |
| `email`        | Email is switched on but a setting is missing             | See "Email" below                                                   |
| `jobs`         | A daily job has not worked for 26 hours, or has never run | Check `CRON_SECRET` is set, then look for `job.` in the Vercel logs |

After a first deployment `jobs` stays until each job has run once, which can
take a day. To run one now:

```bash
curl -H "x-cron-secret: $CRON_SECRET" https://<site>/api/health/jobs/watchdog
```

The jobs are `ledger`, `watchdog` (walk-through releases and refunds that are
due), `email` (emails to try again) and `payments` (bank payments that are due,
and late notes). `?deep=1` with the same header also tests
storage and counts emails that did not arrive.

Nothing calls you when the site goes down. Until a monitoring service is
chosen, someone has to look.

## Backups

**Supabase's free plan makes no automatic backups.** If the database is lost
and you have no file from below, every account and repair is gone.

Make one every day during the pilot, and before every deployment.

First time only:

1. In Supabase, open Database Settings, SSL Configuration, and download the
   certificate.
2. Make a file called `.env.backup` in the project folder. Git ignores it.

   ```
   DATABASE_URL=<Supabase session pooler address, the same one Vercel uses>
   DATABASE_CA_FILE=<path to the certificate>
   BACKUP_PASSPHRASE=<at least 16 characters>
   ```

3. Keep the passphrase in a password manager. Without it a backup cannot be
   opened by anyone.

Then each time:

```bash
node --env-file=.env.backup database/backup.mts backup
```

It only reads the database. The encrypted file goes in `bonawork-backups` in
your home folder. Copy it to a second place. It holds personal information, so
delete old ones; how long to keep them is a question for the lawyer.

**Not in the backup:** photos and documents (they are in the Blob store) and
the settings in Vercel. Keep `AUTH_SECRET` and `DATA_ENCRYPTION_KEY` in the
password manager too: without them operators must set up two-step login again.

## Restore

Practise this once before the pilot starts.

1. Create a **new, empty** Supabase project. Never restore over the old one; the
   script refuses a database that has tables.
2. Add `RESTORE_DATABASE_URL=<the new address>` to `.env.backup`, and point
   `DATABASE_CA_FILE` at the new project's certificate.
3. Run:

   ```bash
   node --env-file=.env.backup database/backup.mts check <file>
   node --env-file=.env.backup database/backup.mts restore <file>
   ```

   It restores everything or nothing, and counts every table.

4. Switch off the Data API on the new project (see "Supabase" below).
5. Change `DATABASE_URL` in Vercel and deploy again.
6. Check `/api/health`, sign in, and open a repair.
7. Do again what happened after the backup: deleted accounts come back, so
   delete them again, and suspend anyone suspended since.
8. Look at each open repair. Money steps on Solana since the backup did happen,
   even if the restored database does not know about them.

## Roll back a bad deployment

1. In Vercel, open Deployments, find the last good one, and choose Instant
   Rollback. The site is back in seconds.
2. The database does not roll back. New versions only add tables and columns,
   so the previous version keeps working. If a release ever removes or renames
   one, its notes must say so, and you need a backup from before it.
3. **Never roll back to a version from before the pilot release.** It does not
   have the pilot's access rules. If no later version is good, pause the project
   in Vercel instead.

## When something goes wrong

**Someone got into an account.** Suspend it on the People page, which signs it
out everywhere. Check the Activity page for what it did. Send a reset link when
the person is back in control. For an operator, also reset their two-step login.

**An operator lost their phone.** They use a recovery code. If those are lost
too, another operator resets it on their own account page. If there is only one
operator, confirm who they are, then:

```bash
curl -X POST -H "x-cron-secret: $CRON_SECRET" -H "content-type: application/json" \
  -d '{"email":"their@address"}' https://<site>/api/auth/two-step/reset
```

Have at least two operators.

**A photo shows a child, or a file is on the wrong repair.** An operator opens
the repair and chooses "Remove this file". Write the reason without naming
anyone.

**A secret leaked.** Replace it in Vercel and deploy again.

| Secret                  | What changing it does                                                            |
| ----------------------- | -------------------------------------------------------------------------------- |
| `AUTH_SECRET`           | Signs everyone out. If `DATA_ENCRYPTION_KEY` is unset, two-step login resets too |
| `DATA_ENCRYPTION_KEY`   | Operators set up two-step login again. Waiting emails are dropped                |
| `CRON_SECRET`           | Nothing for users                                                                |
| `DATABASE_URL` password | Change it in Supabase first                                                      |
| `BONAWORK_*_KEY`        | Open repairs may name the old key. Get the developer before changing one         |

When `AUTH_SECRET` or `DATA_ENCRYPTION_KEY` changes, operators who had two-step
login on must have it reset with the command above.

**Personal information may have been seen by the wrong person.** Write down
what happened and when. Stop it (suspend, remove, replace the secret). Keep the
logs. Tell the Information Officer the same day: POPIA requires the Information
Regulator and the people affected to be told as soon as reasonably possible.
The lawyer confirms the wording.

**The site is down.** Check Vercel's and Supabase's status pages, then
`/api/health`. A free Supabase project pauses after about a week with no use:
open its dashboard and resume it.

## Logs

Each error is one line of JSON: where it happened, the kind of error and its
code. Error messages are left out because they can hold names or email
addresses.

## Email

Off until `EMAIL_PROVIDER` is set. To switch it on, the owner:

1. Verifies a domain in Amazon SES and asks AWS to take the account out of the
   SES sandbox (until then it only sends to addresses you verified).
2. Makes an AWS key that can only send email (`ses:SendEmail`).
3. Sets `APP_URL`, `EMAIL_FROM`, `SES_REGION`, `SES_ACCESS_KEY_ID`,
   `SES_SECRET_ACCESS_KEY`, then `EMAIL_PROVIDER=ses`, and deploys again.

`EMAIL_PROVIDER=record` sends nothing and only writes the delivery log.
Invite and reset links can always be copied by hand.

## The legal pages

`/privacy`, `/terms` and `/paia` show the company's details. The repository is
public, so a person's details are never in the code: set
`BONAWORK_INFORMATION_OFFICER`, `BONAWORK_INFORMATION_CONTACT`,
`BONAWORK_COMPANY_ADDRESS` and `BONAWORK_DATABASE_REGION` in Vercel
(Production), then deploy again. One that is empty shows "[to be added]".

## Supabase

BonaWork's tables do not use row-level security, because only the server
reads them. Supabase can also offer tables through its own web address (the
Data API). **Switch that off:** Project Settings, Data API. Do it before any
real person has an account.
