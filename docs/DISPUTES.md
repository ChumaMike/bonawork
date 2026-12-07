# When a repair does not go to plan

Five things can go wrong. Each has one person who acts, one rule, and a line
in the repair's record. Money rules are enforced by the Solana program
(`solana/programs/bonawork/src/lib.rs`); the application records the reasons
and shows each person only the action that is theirs.

| What went wrong                           | Who acts                               | What happens                                                                                                            | Enforced by                         |
| ----------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| A funder starts and never sends the money | the school, that funder or an operator | After the funding deadline the escrow is cancelled. The repair can be funded again.                                     | program: `cancel_unfunded`          |
| The reviewer is not satisfied             | the assigned reviewer                  | They write what must be put right. Nothing is signed.                                                                   | application                         |
| The contractor puts it right              | the contractor                         | They ask for the check again, before that check's deadline.                                                             | program: `claim_tranche` (revision) |
| The school disagrees with a signed check  | the repair's school                    | Before the waiting time ends, the check is frozen. No money moves.                                                      | program: `open_dispute`             |
| An objection has to be decided            | an operator with no part in the repair | The check goes back to the funder, or back to the reviewer for a fresh look. It can never be released by this decision. | program: `resolve_dispute`          |

Two more outcomes happen by themselves, run by the keeper
(`/api/health/jobs/watchdog`):

- A check that is not signed by its deadline goes back to the funder.
- An objection that nobody decides in time goes back to the funder.

When Check 1 goes back to the funder, Check 2 follows: the job cannot go on.

## The times

| Time                                                          | Pilot value                                           | Set by                                                             |
| ------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------ |
| To send the money after starting                              | 1 day                                                 | `BONAWORK_FUNDING_SECONDS`                                         |
| Waiting time after a sign-off, in which the school can object | 48 hours                                              | `BONAWORK_PILOT_CHALLENGE_SECONDS`                                 |
| To decide an objection, before it is refunded                 | 7 days                                                | `BONAWORK_PILOT_DISPUTE_SECONDS`                                   |
| The reviewer's time after an objection is sent back           | the check's own deadline, or 7 days if that is sooner | `BONAWORK_PILOT_RECHECK_SECONDS`                                   |
| Deadline of Check 1 and Check 2                               | 14 and 28 days by default                             | the school, when it confirms the job (1 to 90 days, and up to 180) |

A check's deadline counts from when funding starts, plus the time allowed for
funding. The waiting time must stay between 1 minute and 7 days: that is the
Solana program's own limit on devnet.

These apply to repairs at real schools. The walk-through keeps its short test
values (a 60-second waiting time chosen on the funder's form).

Every one of these times is written into the escrow when it is made and
cannot be changed afterwards for that repair.

## Rules the code holds to

- Only the repair's own school can object, and only to a check that is signed
  and not yet released.
- Only an operator can decide, never one who is seated on the repair or
  attached to its school.
- A check the reviewer marked "not approved" cannot be signed until the
  contractor has asked for it again.
- Prices cannot change after money is locked. A changed job is a new repair.
- A contractor who stops is not replaced mid-repair: the check's deadline
  passes and its money goes back to the funder.
- The words of a rejection, an objection and a decision are private to the
  repair's school, the people seated on it and oversight
  (`GET /api/issues/:id/exceptions`). Only their SHA-256 goes on chain. The
  public record says that the step happened.
- While an objection is open, or after one ended with money going back to the
  funder, the repair shows publicly as "disputed", whatever it showed before.

## Routes

- `POST /api/issues/:id/escrow/cancel`
- `POST /api/issues/:id/escrow/reject` `{ index, reasons }`
- `POST /api/issues/:id/escrow/claim` `{ index, note }` (also asks again)
- `POST /api/issues/:id/escrow/dispute` `{ index, reason }`
- `POST /api/issues/:id/escrow/dispute/decide` `{ index, outcome, decision }`
- `GET /api/issues/:id/exceptions`: the history and what the caller may do

Tables: `repair_disputes`, `check_rejections`, `cancelled_escrows`. The
escrow's own list of transactions gains `dispute`, `resolve_refund` and
`resolve_recheck`.

## Known limits

- Every on-chain action is signed by a key the server holds (school, reviewer,
  dispute). "The school objects" means a signed-in school account pressed the
  button and the server signed with the school key. That is acceptable on
  devnet and is what real-money escrow must change.
- The program has no part-payment of a check and no way to end a funded
  repair early by agreement.
- An objection to Check 2 comes after the repair already showed as
  "independently verified" for the length of the waiting time.
- If Check 2 is rejected, the school's earlier "the job is finished" still
  stands; it is not asked again.
- There is no appeal against an operator's decision.
