# Real money in escrow

**Status: off.** There is no code path that moves real money. The rand partner
interface accepts only test partners, and the app talks only to Solana devnet. The
pilot does not need any of this: see `PAYMENTS.md`.

**Recommendation.** Ask TradeSafe first. If it can hold money for a school repair, pay
two checks on our instruction, and never release money just because a buyer stayed
silent, the token route is not needed in South Africa. A bank-backed escrow is simpler
for schools to trust and leaves fewer keys to protect. Keep the Solana design for the
case where TradeSafe says no.

## The partners compared

Read on 7 December 2026. "Unknown" means not found on the pages read. Company claims are
their own.

|                                   | ZARP                                   | ZARsc (Supercoin)                                     | VALR Business                                                        | TradeSafe                                                   |
| --------------------------------- | -------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------- |
| What it is                        | Rand token                             | Rand token                                            | Exchange account for companies                                       | Escrow through a bank, no token                             |
| Licence                           | "CASP license pending" [1]             | FSP 53458, Category I and II CASP [4]                 | "Licensed by South Africa's FSCA" [7]                                | On the Reserve Bank's payment provider list [10], see below |
| API                               | Unknown                                | Unknown                                               | Yes [7][8]                                                           | Yes, GraphQL [12]                                           |
| Sandbox                           | Unknown                                | Unknown                                               | Unknown                                                              | Yes [11][12]                                                |
| Fees                              | Unknown                                | Unknown                                               | Unknown                                                              | Two pages differ, see below                                 |
| Limits                            | Unknown                                | Unknown                                               | Unknown                                                              | Unknown                                                     |
| Pays other people's bank accounts | No: only the partner's own account [2] | Pays "your verified bank account" [4]; others unknown | "Local bank accounts" [7]; an older help page says own name only [9] | Yes, the beneficiary's account [11]                         |
| Checks on customers               | Done by its partners [2]               | ID, address, source of funds [4]                      | Unknown for Business                                                 | Merchant verification [11]; others unknown                  |
| Token type                        | Token-2022, 6 decimals                 | Token-2022, 6 decimals                                | Not its own token                                                    | None                                                        |
| Our program accepts it            | Yes                                    | No                                                    | Depends on the token                                                 | Not needed                                                  |

**The tokens**, read from Solana mainnet:

- ZARP `dngKhBQM3BGvsDHKhrLnjvRKfY5Q7gEnYGToj9Lk8rk`: close authority, metadata pointer,
  metadata. The issuer can freeze an account, including our vault.
- ZARsc `5ekaHEqpRUXH4RoZVRMErdJE74bibWAzihMtPcjKyceQ`: permanent delegate, pause,
  changeable transfer hook, transfer fee (now 0), interest (now 0). The issuer could move
  or stop money in our vault, so the program refuses it.

**Reserves.** ZARP reports R88,152,108 against 81,839,840 tokens on 24 November 2026,
attested by Kempen Audit [3]. ZARsc's are at Absa, with monthly agreed-upon procedures by
Moore and no assurance opinion [6].

**TradeSafe, what to confirm.** Its own website refused automated reading, so a person
must check it.

- The Reserve Bank's list names "Trade-Safe Holdings (Pty) Ltd", 2025/544950/07, under
  Nedbank [10]. Is that the company that runs TradeSafe?
- Its shop plugin releases money after 24 hours of buyer silence [11]. That breaks our
  rule that silence is never approval. It must be possible to switch it off.
- Fees, seen only in search results: one page gives 1.15% up to R10,000 and 1.00% from
  R10,001 to R100,000 [13]; another gives 0.75% by EFT, 1.5% by Ozow, 3.0% by card [14].

### Sources

1. https://zarpstablecoin.com/compliance (undated)
2. https://zarpstablecoin.com/terms (1 July 2024), clauses 5.1 and 6.1
3. https://www.zarpstablecoin.com/transparency (24 November 2026)
4. https://www.supercoin.co.za/terms-of-service (undated), clauses 7.1, 9.1, 9.2, 12.3.1
5. Solana mainnet, the two mint accounts above
6. https://pharos.watch/stablecoin/zarsc-supercoin/ (third party)
7. https://chainwire.org/2026/11/17/valr-launches-valr-business-to-power-global-payments-and-treasury-management-for-modern-enterprises/ (press release, 17 November 2026)
8. https://docs.valr.com/ (undated)
9. https://support.valr.com/hc/en-us/articles/360028320512-How-do-I-withdraw-Rand-ZAR-into-my-South-African-bank-account (seen in search results only)
10. https://www.resbank.co.za/content/dam/sarb/what-we-do/payments-and-settlements/regulation/public-lists/public-list-tppp-13-10-2026.pdf
11. https://wordpress.org/plugins/tradesafe-payment-gateway/ (24 April 2026)
12. https://github.com/TradeSafe
13. https://www.tradesafe.co.za/fees/ (seen in search results only)
14. https://www.tradesafe.co.za/faq/ (seen in search results only)

## The design, if the token route is used

1. The funder pays rand to the licensed partner, never to BonaWork.
2. The partner turns it into tokens in the funder's own wallet.
3. The funder signs, and the tokens go into the repair's vault. Only the program can move
   them, and only to the payee or back to the funder.
4. For each check: the contractor asks, the match key confirms that the prices, the escrow
   and the files agree, the reviewer visits and signs, the school can object.
5. After the waiting time anyone can trigger the payment. Missed deadlines refund the
   funder.
6. The partner turns the contractor's tokens into rand in their bank account.
7. Every movement is recorded twice (double entry) and compared with the partner and the
   chain. Differences go to an operator.

A partner's webhook is only a hint: it needs a valid signature, repeats are ignored, and
a wrong amount stops that payment until a person looks.

### What the new program version adds

Written, **not deployed**. GitHub compiled it and 40 program tests passed at `b22cb0d`.
Three later Token-2022 tests (`t39` to `t41`) have not been run.

| Rule                       | How                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------- |
| Changing a platform key    | The admin names the new key, then the new key signs. Existing escrows keep their keys. |
| Longest re-check           | 30 days                                                                                |
| Most per repair            | R100 000, fixed in the code so a stolen key cannot raise it                            |
| Tokens with extensions     | Only close authority, metadata pointer and metadata. Anything else is refused.         |
| Escrows that already exist | Same account layout and instructions                                                   |

The cap assumes one token is one rand. If the server's limit for test money
(`MAX_SANDBOX_CASH_IN_CENTS`) stays above R100 000, larger test repairs will fail after an
upgrade.

## Who signs

Today the server holds test keys for the contractor, school, reviewer and test funder.
Whoever controls the server could act as all of them. That is acceptable only with test
money.

The replacement is written and off (`BONAWORK_OWN_KEYS`, ignored in production). Each
person proves they hold their key. The server builds one exact transaction for one person
and one step, and refuses anything else that comes back. An escrow is created only when
all four people have their own key. It has no screen yet.

| Wallet             | Price                                                | Who can use the key                                                   | New phone      | Export          |
| ------------------ | ---------------------------------------------------- | --------------------------------------------------------------------- | -------------- | --------------- |
| Privy [a]          | Free under 500 monthly users, then from $299 a month | Two shares, both needed. Depends on setup: a server key can be owner. | Not found      | Yes, for Solana |
| Turnkey [b]        | 25 signatures a month free, then $0.10 each          | Key stays in an enclave; can be limited to the person's passkey       | Not found      | Yes             |
| Dynamic [c]        | $249 a month up to 5,000 users; free sandbox         | Split key (MPC)                                                       | Not found      | Not found       |
| Web3Auth [d]       | Free to 1,000 monthly wallets, then from $69         | Split key listed under Enterprise                                     | Backup factors | Not found       |
| Key in the browser | Free, written                                        | Only that browser                                                     | Lost           | No              |

**Choice:** try Privy first, because it has email and SMS login, documented Solana export
and a free tier larger than a pilot. Before real money, confirm in writing how a person
gets back in on a new phone, and set it up so that our server can never sign alone. The
browser key is for devnet trials only.

[a] https://www.privy.io/pricing (4 December 2026),
https://docs.privy.io/security/wallet-infrastructure/architecture.md,
https://docs.privy.io/controls/authorization-keys/owners/overview.md,
https://docs.privy.io/recipes/mobile-key-export.md
[b] https://www.turnkey.com/pricing,
https://docs.turnkey.com/security/non-custodial-key-mgmt.md,
https://docs.turnkey.com/support/dashboard/export-wallet.md
[c] https://www.fireblocks.com/dynamic-pricing
[d] https://web3auth.io/pricing.html

## Platform keys held by more than one person

| Key             | What it can do                                       | Who should hold it                                                   |
| --------------- | ---------------------------------------------------- | -------------------------------------------------------------------- |
| Program upgrade | Replace the program, so everything                   | Multisig, 3 of 5, at least two people outside BonaWork, with a delay |
| Admin           | Create escrows, list reviewers, pause, name new keys | Multisig, 2 of 3, for keys and pausing                               |
| Dispute         | Decide objections: refund, or check again            | Multisig, 2 of 3, people with no part in the repair                  |
| Match           | Confirm a request for payment                        | A server key in a key service, changed regularly                     |
| Fee payer       | Pay network fees                                     | A server key with a small balance                                    |

Today the admin key also creates every escrow, so it must be online. Split off a
"create escrow" key that can do nothing else before the admin key moves to a multisig.
Squads lists program upgrade authorities among the things it can hold
(https://docs.squads.so/main, undated). Its price was not found.

## Threat model

| Threat                                      | What limits it now                                                | Still open                                                                                                       |
| ------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| The server is taken over                    | The program pays only the stored payee or the funder              | It holds the test keys for all parties. Own keys must be on first.                                               |
| Admin key stolen                            | Cannot move money in an escrow or raise the cap                   | Could list a false reviewer for new escrows                                                                      |
| Upgrade key stolen                          | Nothing                                                           | Everything is lost. Multisig and delay are a must.                                                               |
| Match key stolen                            | The contractor and the reviewer must still sign                   | A request without a real check behind it                                                                         |
| Dispute key stolen                          | Can only refund the funder or allow a re-check of at most 30 days | An unfair refund                                                                                                 |
| Contractor and reviewer work together       | The school can object; an operator assigns the reviewer           | All three together can still cheat                                                                               |
| School objects to avoid a fair payment      | Disputes have a time limit and a separate decider                 | If nobody decides in time, the funder is refunded and the contractor goes unpaid. Change this before real money. |
| Token issuer freezes the vault              | Risky token types are refused                                     | ZARP can still freeze. Needs an agreement with the issuer.                                                       |
| Token loses its value, or the partner fails | Small cap, short holding time                                     | Who carries the loss? A question for the lawyer.                                                                 |
| False or repeated webhook                   | Signature, age limit, repeats ignored, amounts compared           | Each partner's own signing must be tested                                                                        |
| Transaction times out                       | Shown as unknown, checked on the chain before anyone tries again  | The person has to wait about two minutes                                                                         |
| Invoice fraud: changed bank details         | The partner pays only a verified account                          | Changing that account needs a second check by phone                                                              |
| A person loses their phone                  | Deadlines refund the funder                                       | Contractor may go unpaid. Recovery must work before real money.                                                  |

## What an audit must cover

- The Solana program: every instruction, the Token-2022 allow-list, key changes, rounding,
  deadlines, and who can block a payment.
- The server code that builds and co-signs transactions: `src/server/escrow/`,
  `src/server/solana/`, `src/solana/`.
- Partner webhooks, double entry and reconciliation: `src/server/payments/rand/`.
- Key storage, deployment rights and the upgrade process.
- A second look after fixes, and proof that the deployed program matches the source.

## What it would cost to run

Estimates, not quotes.

| Item                        | Estimate                                                                                  | Source                                      |
| --------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------- |
| Program audit, once         | $7,000 to $20,000 for a simple program; $15,000 to $80,000 or more at a larger firm       | [Zealynx][z], a vendor; [Spark][s], undated |
| Solana storage per repair   | About 0.0087 SOL, plus 0.0015 for each new token account. The program does not return it. | Read from mainnet, 7 December 2026          |
| Solana fee                  | 0.000005 SOL per signature, before any priority fee                                       | Read from mainnet, 7 December 2026          |
| Solana connection           | Free to $49 a month                                                                       | https://www.helius.dev/pricing              |
| Wallets                     | Free for a pilot, then $69 to $299 a month                                                | Table above                                 |
| Rand partner                | Unknown for tokens; about 0.75% to 1.15% by EFT at TradeSafe                              | Table above, to be confirmed                |
| Lawyer, insurance, licences | Unknown                                                                                   | Ask for quotes                              |

[z]: https://www.zealynx.io/blogs/audit-pricing-2026
[s]: https://www.spark.money/tools/crypto-smart-contract-audit-cost-comparison

## Before real money is switched on

Every line must be true, and the owner must confirm the first three in writing.

- [ ] A lawyer or the regulator has cleared this exact design.
- [ ] A licensed partner is signed, and the contract says who carries a loss.
- [ ] The program and the server code are audited, and the serious findings are fixed.
- [ ] The audited version is deployed, and anyone can check that it matches the source.
- [ ] People sign with their own keys. The server holds none of them.
- [ ] An objection nobody decides no longer refunds the funder by itself.
- [ ] Getting back in after losing a phone has been tested with real people.
- [ ] Upgrade, admin and dispute keys are each held by more than one person.
- [ ] The partner's sandbox passed our fail, delay, repeat and wrong-amount tests.
- [ ] Reconciliation runs every day and someone is named to act on differences.
- [ ] Pausing, refunding and replacing a key have each been rehearsed.
- [ ] The partner does its identity checks on funders and contractors.
- [ ] The terms, the privacy notice and the screens say who holds the money.
- [ ] The first repair is small, and everyone in it knows it is the first.
