# Bank payments (the first pilot)

The funder keeps their own money and pays the contractor straight from their
bank. BonaWork never holds it, never moves it and stores no bank details. It
records what was agreed, what was checked, and what each side says happened.

**What this does not do.** A commitment is a promise. The funder could still
fail to pay, and BonaWork cannot make them. The funder sees this before
committing and the contractor sees it before starting.

## Which way a repair is paid

| Repair           | Mode                                              |
| ---------------- | ------------------------------------------------- |
| At a real school | `bank`                                            |
| Walk-through     | `escrow_sandbox` (test rand on Solana devnet)     |
| Devnet tests     | `escrow_sandbox`, by a setting production ignores |

The mode is fixed when the repair is funded. A repair with an escrow can never
get a bank commitment, and the other way round, even if the setting changes.

## The states

Each repair has two checks, each with its own amount. These five names are the
only payment states:

| State                  | Meaning                                                          | Who moves it there   | Who acts next |
| ---------------------- | ---------------------------------------------------------------- | -------------------- | ------------- |
| `committed`            | The funder accepted the terms. Nothing is due yet.               | funder               | see below     |
| `payment_due`          | Signed, and the waiting time passed with no open objection.      | the clock            | funder        |
| `funder_says_sent`     | The funder added a proof and a reference. It is not "paid".      | funder               | contractor    |
| `contractor_confirmed` | The contractor says the full amount arrived.                     | contractor           | nobody        |
| `problem_reported`     | It did not arrive, was too little, or the funder cannot pay yet. | contractor or funder | see below     |

While a check is `committed`, its work has a stage of its own:

| Work stage   | Meaning                                          | Who acts next                                      |
| ------------ | ------------------------------------------------ | -------------------------------------------------- |
| `waiting`    | The contractor has not asked for it              | contractor                                         |
| `asked`      | Proof is added and the check is asked for        | reviewer (Check 2: the school says finished first) |
| `fix_needed` | The reviewer did not approve it                  | contractor                                         |
| `signed`     | The reviewer signed; the waiting time is running | nobody, or the school if it objects                |
| `objected`   | The school objected                              | operator                                           |
| `ended`      | This check will not be paid                      | nobody                                             |

## The order

1. The school names the contractor and confirms the prices.
2. The funder reads the terms and commits. The amounts, contractor, times and
   fee are copied into the commitment and cannot change. The request carries a
   fingerprint of the offer, so a price that changed meanwhile is refused.
3. The contractor reads the same warning and says they are starting.
4. The contractor adds proof for Check 1 and asks for it.
5. The reviewer visits and signs. The signature covers the checklist and the
   fingerprints of the files on that check.
6. The school has 48 hours to object. After that the payment is due.
7. The funder pays by EFT, then adds the proof, reference and amount.
8. The contractor looks in their own bank account and says what arrived.
9. Check 2 goes the same way. It can be asked for once the contractor has
   confirmed the Check 1 money.

The report becomes `verified` when the waiting time after Check 2 ends with no
objection, under the reviewer's name. `verified` cannot be undone, so it is not
set while the school can still object.

## When it does not go to plan

| What happened                            | What the code does                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Withdrawal before work starts            | The funder, contractor or an operator ends it. The funder's seat opens and the repair can be funded again.                           |
| Withdrawal after work starts             | The funder is refused, unless a check's deadline has passed and the contractor has not asked for it or not fixed it.                 |
| The repair must stop for another reason  | An operator with no part in it ends the checks that are not due yet, with a reason. A payment already due stays due.                 |
| The reviewer is slow                     | The contractor is not punished: a check that was asked for cannot be ended by the funder.                                            |
| Objection before a check is asked for    | Refused: there is nothing to object to yet.                                                                                          |
| Objection after it is asked for          | The check is frozen. The reviewer cannot sign it.                                                                                    |
| Objection after signing, in the 48 hours | The check is frozen. Payment does not become due.                                                                                    |
| Objection after the 48 hours             | Refused: the payment is already due. The school is told to contact BonaWork.                                                         |
| Deciding an objection                    | An operator with no part in the repair sends it back to the reviewer, or says the check is not owed. They cannot make a payment due. |
| Nobody decides an objection              | It stays frozen and the operators are reminded. It never times out against either side.                                              |
| Check 1 is ended or not owed             | Check 2 ends too.                                                                                                                    |
| Late payment                             | After 7 days it shows as late, and the funder, contractor and operators get one note. It stays `payment_due`.                        |
| The funder cannot pay yet                | They say why (for example the account could not be confirmed). `problem_reported`; they can still pay.                               |
| Part payment                             | The contractor enters what arrived. `problem_reported` until the rest arrives. Part payments add up.                                 |
| Too much was paid                        | `contractor_confirmed`, with the extra shown. The two settle it directly and the operators are told.                                 |
| The money did not arrive                 | `problem_reported`. If it arrives later the contractor confirms it. BonaWork never confirms for them.                                |
| The money was taken back                 | The contractor reports it, even after confirming. `problem_reported`.                                                                |
| The contractor does not answer           | After 7 days the contractor and operators get one note. Silence is never a confirmation.                                             |
| The same proof twice                     | Refused, on this repair or any other (the file's fingerprint).                                                                       |
| The same request twice                   | Each request has an id. A repeat returns the current state and changes nothing.                                                      |
| Two requests at once                     | The repair is locked for each change, so the second sees the result of the first.                                                    |

## Who may do what

Every action is checked on the server: the account, its approval, its seat on
this repair, the wall between real and test work, and the stage.

| Action                                     | Only                                        |
| ------------------------------------------ | ------------------------------------------- |
| `commit`                                   | an approved funder, while no one is funding |
| `start`, `ask`, `received`, `not_received` | the contractor named in the commitment      |
| `reject`, `sign`                           | the reviewer an operator assigned           |
| `object`                                   | the repair's own school                     |
| `decide`                                   | an operator with no part in the repair      |
| `sent`, `cannot_pay`                       | the funder who committed                    |
| `end`                                      | as in the table above                       |

Amounts and proofs of payment are for the school, funder, contractor and
operators. The reviewer does not see references or proofs. The public history
says that a step happened, never the words, and never that someone has not paid.

## Bank-detail fraud

The usual fraud is an email or invoice with a changed account number.

- BonaWork stores no bank details and never sends any. A message that claims to
  carry new bank details from BonaWork is false, and the screens say so.
- The funder uses the contractor's own invoice, and phones a number they
  already had (not one from the invoice or email) to confirm the account.
- The funder ticks that they did this before recording a payment.
- A reference with nine or more digits in a row is refused, because it may be
  an account number.
- Proofs of payment do show bank details. They are private files. The funder is
  asked to cover account numbers first.

## The record

Every change adds one entry to `bank_payment_events`. An entry holds the hash
of the one before it, so a changed, removed or reordered entry breaks the chain
(`verifyHistory`). Entries hold ids, amounts, file fingerprints and salted
hashes of what people wrote; the words live elsewhere and can be removed
without breaking the chain.

**Its limit.** Someone with full control of the database could rewrite the
whole chain. The latest hash is shown to the repair's people as a record code.
A code noted earlier that no longer appears in the history proves a rewrite.

### Putting the record on a public chain (not active)

Only one 32-byte root for all repairs per day would be published, never a
repair, name, amount or file. Costs and options are in `docs/REAL_ESCROW.md`.

## Fee

Off. The owner has not chosen one. When switched on, the fee is fixed in the
commitment, shown before the funder accepts, and invoiced separately. It is
never taken from the contractor's money.

## Settings

| Name                                       | Default | Meaning                                                   |
| ------------------------------------------ | ------- | --------------------------------------------------------- |
| `BONAWORK_REAL_SCHOOL_MODE`                | `bank`  | `escrow_sandbox` for devnet tests. Ignored on production. |
| `BONAWORK_BANK_PAY_DAYS`                   | 7       | Days to pay once due. Fixed in each commitment.           |
| `BONAWORK_PILOT_CHALLENGE_SECONDS`         | 172800  | The waiting time (48 hours), shared with the escrow.      |
| `BONAWORK_FEE_ENABLED`, `BONAWORK_FEE_BPS` | off     | The fee, in hundredths of a percent. Both are needed.     |

## Routes

- `GET /api/issues/:id/payments`: the mode for anyone; the commitment, history
  and allowed actions for the repair's people; the offer for a funder.
- `POST /api/issues/:id/payments`: `{ requestId, action, ... }`.
- `GET /api/health/jobs/payments`: once a day, marks payments due and sends the
  late notes. Opening a repair or a work list also marks its payments due, so
  nobody waits for the daily run (`settleDue`).

The escrow's own routes refuse a repair in bank mode.
