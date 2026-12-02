# Notifications

A short in-app note to the person who has to act next on a repair, or who
should know that something happened to it. Email, WhatsApp and SMS are not
built yet.

## Who hears about what

| When                                    | Who                                                |
| --------------------------------------- | -------------------------------------------------- |
| The school names a contractor           | the contractor                                     |
| The money is locked                     | the contractor, the school                         |
| The contractor asks for Check 1         | the reviewer, or the operators if none is assigned |
| An operator assigns a reviewer          | the reviewer                                       |
| The contractor asks for Check 2         | the school (to confirm the job is finished)        |
| The school confirms the job is finished | the reviewer, or the operators if none is assigned |
| The reviewer signs a check              | the school, the funder, the contractor             |
| A check is released                     | the contractor, the school, the funder             |
| The reviewer does not approve a check   | the contractor, the school                         |
| The contractor asks for a check again   | the reviewer                                       |
| The school objects to a signed check    | the operators, the funder, contractor and reviewer |
| An operator decides an objection        | the school, the funder, contractor and reviewer    |
| Unfinished funding is cancelled         | the school, the funder who had started             |

"The school" is every school admin account at the repair's school. "The
operators" are all operator accounts that are not suspended.

## Rules

- Only real repairs. The walk-through's test accounts are shared by everyone,
  so they get no notes.
- A note names the repair by its title and reference. It never holds a
  person's name, an amount or evidence.
- The same event never makes the same note twice for the same person
  (`notifications.dedupe_key`), so a retried request does not repeat it.
- A note leads to the repair's own page, which checks again who may see what.
- A failure to record a note is logged and never stops the action that caused
  it.
- A person reads and marks only their own notes.

## Where

- `src/server/notifications/index.ts`: `notifyRepair`, the wording, the
  recipients.
- `GET /api/notifications`, `POST /api/notifications` (`{ ids? }` marks read).
- `/notifications`, and a "Notifications (n)" link in the header for real
  accounts. The count is read once, then every minute while the tab is in view.

## Not built, and what each needs

- **Email.** A sending service and a verified sending address (the owner
  chose AWS; SES needs the domain verified and a move out of its sandbox),
  wording approved, and a delivery log with retries.
- **WhatsApp and SMS.** A provider, per-message cost, and each person's
  consent to be messaged that way.
- **Preferences.** There is nothing to switch off yet: in-app notes about your
  own repairs are always on.
