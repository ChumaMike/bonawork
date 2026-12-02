# BonaWork

> **This is BonaWork on Solana devnet.** It is not the older Bona Chain /
> BonaBlock project on Avalanche Fuji. The `contracts/` and `verifier/` folders
> are that earlier EVM work, kept for reference only.

Repair money for South African schools, held in escrow on Solana devnet.
BonaWork enforces agreed payment conditions around recorded inspection
evidence.

**Live site: [bonawork.vercel.app](https://bonawork.vercel.app)** · Solana
devnet · test rand, no real money.

## Try it in five minutes

1. Open [bonawork.vercel.app/sign-in?guide=1](https://bonawork.vercel.app/sign-in?guide=1).
   Pick one of the five test accounts (one click each). Your browser gets its
   own repair, so other testers never move your case: two of four toilets
   leak at Thandolwethu Primary. `?guide=1` shows a strip that says whose
   turn it is (`?guide=0` hides it).
2. **Nomvula (school)** finishes the report and confirms the checked quote.
3. **Naledi (funder)** locks R5 000 test rand in the escrow on Solana. Choose
   **Pay R5 000 with Pollar** to pay from an email wallet (Pollar emails you a
   code; the wallet is topped up with test rand first, the stand-in for a
   bank deposit), or **Lock R5 000 with the test key** for one click.
4. **Themba (contractor)** asks for Check 1.
5. **Sipho (independent reviewer)** loads the checklist, presses **Mark all as
   looks right** and **Finish review**, reads Bona Guardian's check of the
   transaction, then signs Check 1.
6. **Anyone** (sign out, or _Continue without signing in_) tries to release it
   at once: the program refuses (`ChallengeWindowActive`). After the
   60-second challenge window, R3 000 goes to the supplier, with a Solana
   Explorer link for each transaction.
7. Check 2 repeats this for the labour: the school says the toilets work,
   Sipho signs, and R2 000 goes to the contractor.

Switch person at any time from your name at the top of the page. When the
case is finished, Nomvula's page has **Start a new case**.

| Person          | What they do                                        | Their page |
| --------------- | --------------------------------------------------- | ---------- |
| Nomvula Dlamini | School admin: reports, can object, confirms the job | `/school`  |
| Naledi Dlamini  | Funder, Vaal Ridge repair fund: locks the money     | `/fund`    |
| Themba Zulu     | Contractor, plumber: does the work, asks for checks | `/jobs`    |
| Sipho Mokoena   | Independent reviewer: signs each check              | `/checks`  |
| Anyone          | Not signed in: watches the money, can release it    | `/demo`    |

Latest full run on the live site (29 Nov 2026, case `BB-2026-000145`):
R5 000 locked, Check 1 claimed and signed, the early release refused
(`ChallengeWindowActive`), then R3 000 released to the supplier in
[4PG8o…R563dG](https://explorer.solana.com/tx/4PG8oJPLANANXbaKKdiYWhdErT2ccpyQAQpThxLpQbB7PPuk9q1Q8XZbYz4tDDnzw33yewFJdP7Ya3nkb3R563dG?cluster=devnet).

A community member reports a broken thing at a school. A funder puts money for
the repair into an escrow. An independent reviewer, who does not work for the
school, the funder or the contractor, makes two checks, one per payment part:

| Check                          | What the reviewer confirms            | What it releases                              | Released to                          |
| ------------------------------ | ------------------------------------- | --------------------------------------------- | ------------------------------------ |
| **Check 1: Materials on site** | The delivered items match the invoice | The materials part, paid on verified delivery | The supplier, or else the contractor |
| **Check 2: Work done**         | The work is installed and working     | The rest                                      | The contractor                       |

Each check's payee is written into the escrow when it is made and cannot be
changed afterwards; the program checks every release against it. So the
materials money can go straight to the supplier who delivered them.

The materials part is paid on verified delivery of materials, never as an
upfront advance. For each check the contractor first claims it with
fingerprints of the evidence and of the invoice match; the reviewer then
verifies; after a challenge window anyone can release that part. If nobody
verifies before the deadline, that part goes back to the funder.

Evidence (photos, invoices, notes) stays private in the app. Only SHA-256
fingerprints go on chain. No learner photos are needed.

**What is simulated, and labelled so on screen:** the money is **test rand**
(token `BDZAR`, 2 decimals, no real value); the funder, contractor and
reviewer (and the supplier and school, where they appear) sign with
**test keys held by the server on devnet**; and the challenge window is
**60 seconds** as a test setting (real cases would use days). A release is a
sandbox payout instruction carried out by the program, never a payment. AI
never approves, verifies or signs anything.

## Live on devnet

| What                                               | Address                                                                                                                                           | Role                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Program `bonawork` (Anchor, upgradeable on devnet) | [`5LkegW1dBfTL1Xiw2n15Rt99ZVcG4uipCjDH9bMiyEGY`](https://explorer.solana.com/address/5LkegW1dBfTL1Xiw2n15Rt99ZVcG4uipCjDH9bMiyEGY?cluster=devnet) | Holds every escrow's rules: claim, verify, challenge window, release, refund, dispute |
| Test rand mint `BDZAR` (2 decimals)                | [`5AHRPsVABhZESFmPMXX9jeYb6krkz9XUAsLy1LiWXud3`](https://explorer.solana.com/address/5AHRPsVABhZESFmPMXX9jeYb6krkz9XUAsLy1LiWXud3?cluster=devnet) | The only token an escrow accepts. No real value                                       |
| Admin                                              | [`1256WGST3eD9eJkftLrLnnMrA42ioXRrFLEdM17Wtif1`](https://explorer.solana.com/address/1256WGST3eD9eJkftLrLnnMrA42ioXRrFLEdM17Wtif1?cluster=devnet) | Creates escrows, lists reviewers                                                      |
| Match key                                          | [`5g1LswC7r4uAQST8M4YWKqM9JcT2qnPoye939jf1yjjt`](https://explorer.solana.com/address/5g1LswC7r4uAQST8M4YWKqM9JcT2qnPoye939jf1yjjt?cluster=devnet) | Co-signs a claim once invoice, order and delivery match                               |
| Dispute authority                                  | [`EqEmop4L62J1EXgqvDEVDS2M2pTTHDTtnvoxfivCmzze`](https://explorer.solana.com/address/EqEmop4L62J1EXgqvDEVDS2M2pTTHDTtnvoxfivCmzze?cluster=devnet) | Settles a school's objection                                                          |
| Fee payer                                          | [`J2bMwzDURRuKWJunXu1ZEjdzjFV1tRWmYJk8pDwrMHuz`](https://explorer.solana.com/address/J2bMwzDURRuKWJunXu1ZEjdzjFV1tRWmYJk8pDwrMHuz?cluster=devnet) | Pays network fees, so nobody needs SOL                                                |
| Treasury                                           | [`CBu6NtDfY3pq56Wf5Re7bSbJBfuNjp3r1MHzofgumepY`](https://explorer.solana.com/address/CBu6NtDfY3pq56Wf5Re7bSbJBfuNjp3r1MHzofgumepY?cluster=devnet) | Mints test rand for the sandbox cash-in                                               |
| Keeper (Escrow Watchdog)                           | [`K1RpcZWdwB9Py8usGfPWDYn9W3DiCcRkjKUcZCUrWCX`](https://explorer.solana.com/address/K1RpcZWdwB9Py8usGfPWDYn9W3DiCcRkjKUcZCUrWCX?cluster=devnet)   | Sends releases and refunds when the program allows them                               |
| Reviewer test key                                  | [`DJ4nwQdup8vvACbcFpmn2rB28fcwt3LDnFgGGGLAVqRh`](https://explorer.solana.com/address/DJ4nwQdup8vvACbcFpmn2rB28fcwt3LDnFgGGGLAVqRh?cluster=devnet) | Sipho's signing key on devnet                                                         |

The same list is in [`config/solana-devnet.json`](config/solana-devnet.json),
which the app reads. Challenge window: 60 seconds minimum (the test setting
used here), 7 days maximum.

## Architecture

```mermaid
flowchart LR
  subgraph People
    S[School admin] --- F[Funder]
    F --- C[Contractor]
    C --- R[Independent reviewer]
  end
  subgraph App["Next.js on Vercel (bonawork.vercel.app)"]
    UI[Screens: /school /fund /jobs /checks /issues]
    API[API routes /api/issues/:id/escrow/*]
    G[Bona Guardian: fixed rules check each transaction]
    AI[Bona AI: explains, never signs]
    W[Escrow Watchdog: cron keeper]
  end
  DB[(Supabase Postgres: cases, evidence, fingerprints)]
  P[[Solana devnet: bonawork program + vault]]
  PO[Pollar email wallet]
  FC[Firecrawl: SA shop prices]
  EL[ElevenLabs: voice]
  People --> UI --> API
  API --> DB
  API --> G --> P
  W --> P
  F -. optional .-> PO --> P
  API --> FC
  UI --> EL
  UI --> AI
```

What lives where: evidence (photos, invoices, notes) stays private in
Postgres; only SHA-256 fingerprints and the money go on chain. The program,
not the app, decides whether money can move: the app can only ask, and a
refused request (for example `ChallengeWindowActive`) is shown as the
program's own answer.

### One case through the app's API (26 Nov 2026, upgraded program)

Case `BB-2026-000118`, Check 1 R3 000 released to the demo supplier
([`AttB…523c`](https://explorer.solana.com/address/AttBDv1oG7aqrhBeMZB57DAum8esaH32CRepdMKY523c?cluster=devnet)),
Check 2 R2 000 to the demo contractor, 60-second challenge window. Escrow
[`DY5uH39z…tqrS`](https://explorer.solana.com/address/DY5uH39zkQkduKAfsYnZJoifmW2sUDChvw7e5doytqrS?cluster=devnet).

| Step                                                               | Transaction                                                                                                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Create escrow (Check 1 to the supplier, Check 2 to the contractor) | [2Rn1k…o1y4AP](https://explorer.solana.com/tx/2Rn1kQxQi8GssSZ6U58EU2QDARaVNxcfoyJTapQv3Mbja7WwsozWgaET1DmnZWeiF6dfhbTRxGDcK8XZhHo1y4AP?cluster=devnet) |
| Sandbox cash-in to the demo funder                                 | [4oEkA…UQS2UJ](https://explorer.solana.com/tx/4oEkARyFmfKhzG9AyUUQNeFxGQjeeQxDMoah8dur6FEjbEbe6uCN3agZZyaxGUTvcrDJSVv2eBQrokHayUQS2UJ?cluster=devnet)  |
| Demo funder moves R5 000 into the vault                            | [5UMhx…YpxhJh](https://explorer.solana.com/tx/5UMhxyNLryFusgkW4BQJarzZyGHQCJhM2VZQdM8mELxeRVwkHRY3R69PrXodzBxxhigV8yucDyF4H5tNvyYpxhJh?cluster=devnet) |
| Activate funding                                                   | [5qZoB…D8jaEu](https://explorer.solana.com/tx/5qZoBamRXekFDUHdkUSrnjpCiphhtcSfgBrXfC17qCo4vqyG2q9KdGrWHuoz7U7TwDhwfHpj87UXi4bmYnD8jaEu?cluster=devnet) |
| Contractor claims Check 1                                          | [3J9M1…tErGFm](https://explorer.solana.com/tx/3J9M1ceB8ADBHAbCiG2CwwK3tC4Vr72g9dpCDjqKVrEbEcswgATtLxqw5WjqSBFHtV81G81JGYrAcLuf8GtErGFm?cluster=devnet) |
| Reviewer verifies (Guardian: no findings)                          | [5FP3f…vqQ7FJ](https://explorer.solana.com/tx/5FP3fFV4vKRuHD3CCitRPaj31534HVf55VSewYweFbQUYAeidXXLc5auscErsNvP6Wyh7ZNm1SFHYfMRBWvqQ7FJ?cluster=devnet) |
| Release straight away                                              | Refused by the program: `ChallengeWindowActive`, "The money is locked until the challenge window ends." (HTTP 409)                                     |
| Escrow Watchdog releases Check 1 to the supplier after 60 s        | [4DaWc…uz2iMC](https://explorer.solana.com/tx/4DaWcu4Ho6a936twZvAnP8Gn9eG6DyJtppNNESDXhkeE7y3ZobwY9jHEmG4ycx7QLnxFbZmtrLFZqxrkxDuz2iMC?cluster=devnet) |

Escrows made before the 26 Nov program upgrade (for example `HW7ymY4c…LZ3U`)
use the older account layout. The app lists their transactions but no longer
reads their state.

`scripts/solana/demo-journey.ts` runs the same journey from the command line.

## How it fits together

```
Anchor program bonawork (solana/programs/bonawork, 34 LiteSVM tests)
  create_escrow (with a payee per check) · activate_funding · claim_tranche
  verify_tranche · release_tranche (to that check's payee) · refund_expired
  open/resolve dispute · reassign_reviewer · sweep_surplus
        ▲
src/solana/              client: instruction builders, account decoders, error names
src/solana/guardian/     Bona Guardian: decodes a transaction, checks it against
                         what the case expects, describes it in plain lines
src/server/solana/       escrow adapter (server keys, RPC, retries) + Escrow Watchdog (keeper)
src/server/escrow/       ties a case to its escrow (table escrow_cases), each step, ReviewerSigner
src/app/api/issues/[id]/escrow/   fund · claim · verify/prepare · verify/submit · release · refund
                                  sweep · reviewer · GET
src/app/api/cron/watchdog/        keeper run, behind CRON_SECRET
src/features/escrow/     screens: /issues/:id/escrow and /issues/:id/escrow/review
src/server/price-check/  invoice prices against South African shops (Firecrawl)
```

**Bona Guardian** is a set of fixed rules, not AI. Before the reviewer signs, it
checks that the transaction calls only the BonaWork program, names the right
escrow, stage, evidence revision and fingerprints, caps the compute budget, and
pays the fee from the platform feepayer. The reviewer screen shows its findings
and the plain description; signing is disabled if it finds an error. The server
checks the signed transaction again before adding the feepayer signature.

**Who signs.** Funder: a server-held demo funder key ("Fund this repair"), with a
wallet seam ready (`prepareWalletFunding` + `confirmWalletFundingAndActivate` in
`src/server/escrow/cases.ts`). Contractor: a demo contractor key plus the match
key. Reviewer: the **Demo reviewer key (devnet)**, labelled as such on screen.
Reviewer signing sits behind the `ReviewerSigner` interface
(`src/server/escrow/reviewer-signer.ts`), so an embedded wallet can replace the
demo key later. Release, refund and sweep: the keeper key, when the program
allows it. Reviewer change: the platform admin key and the school key together
(a demo school key on devnet), through `POST /api/issues/:id/escrow/reviewer`.

## Who can stop or delay each step

Read from the program (`solana/programs/bonawork/src/lib.rs`). "Stop" means a step cannot happen; the fallback says where the
money goes then.

| Key                                     | What it can do                                                                             | What it can stop or delay                                                | Fallback                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Admin (platform)                        | Creates escrows, pauses new escrows, adds or deactivates reviewers                         | New escrows (pause). Verification, by deactivating the assigned reviewer | Unverified parts refund to the funder after the verification deadline                                             |
| Admin + school, together                | Replace an escrow's reviewer with another listed, active reviewer                          | Nothing on their own; blocked while a check is verified or disputed      | Neither can do it alone                                                                                           |
| Match key (platform)                    | Co-signs every claim, after the invoice / order / delivery match                           | Claims: without its signature the contractor cannot claim                | Refund to the funder after the verification deadline                                                              |
| Reviewer                                | Verifies each check                                                                        | Release: nothing is released without the reviewer's verification         | Refund to the funder after the verification deadline                                                              |
| School (or the funder's challenger)     | Opens a dispute on a verified check during its challenge window                            | Release of that check while the dispute is open                          | Dispute authority decides; if it does not, refund after the dispute timeout                                       |
| Dispute authority (platform)            | Settles a dispute: refund that part, or send it back for a fresh check with a new deadline | Release of a disputed check                                              | If it does nothing, anyone can refund after the dispute timeout                                                   |
| Keeper (platform)                       | Sends release, refund and sweep transactions when the rules allow (Escrow Watchdog)        | Nothing: these are open to any caller, and the screen has "Release now"  | Anyone can send the same transaction                                                                              |
| Upgrade key (program upgrade authority) | Can deploy a new version of the program on devnet                                          | Anything, in principle: a new version can change the rules               | None on chain. This is a devnet build; a production release would need the authority locked or held by a multisig |

The current program moves vault money in three ways only: release (to the
payee fixed in the escrow for that check, after verification and the challenge
window), refund (to the funder), and sweep (only tokens beyond what the open
checks are owed, to the funder). An upgrade of the program could change that, as the last row says.

## Run it

Requirements: Node.js 22+, pnpm 11.

```bash
pnpm install
pnpm dev        # http://localhost:3000
```

Without any variables the app runs on PGlite (in-process Postgres in
`.data/pglite`, migrated and seeded on first start) with an in-memory ledger.
For the escrow screens, create `.env.local` with only the values you set (an
empty `NAME=` line fails validation):

```bash
NEXT_PUBLIC_API_SOURCE=live
BONAWORK_KEYS_DIR=/path/outside/the/repo/keys   # local dev only: keypair files
CRON_SECRET=<random>
```

Sign in from `/sign-in`: one click on a test account. `buyer@vaalridge.demo`
funds, `supplier@emseni-supplies.demo` claims, `reviewer@vaalridge.demo`
verifies. On your own machine the test accounts also take the local test
password (see `LOCAL_TEST_PASSWORD` in `src/server/env.ts`). On a production
build they have no password unless `DEMO_ACCOUNT_PASSWORD` is set; they are
reached through the walk-through only.

| Command            | What it does                                         |
| ------------------ | ---------------------------------------------------- |
| `pnpm check`       | lint + typecheck + unit tests                        |
| `pnpm e2e`         | browser tests at 390, 768 and 1440 px                |
| `pnpm e2e:live`    | browser tests against a deployment (`LIVE_BASE_URL`) |
| `pnpm build`       | production build                                     |
| `pnpm db:generate` | new SQL migration after editing `database/schema.ts` |

### Tests

| Suite                   | Where                   | What it covers                                                                                          |
| ----------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------- |
| Unit and API (Vitest)   | `src/**/*.test.ts(x)`   | 871 tests: screens, the walk-through steps, escrow API, Bona Guardian rules, price check, voice, agents |
| Verifier (Vitest)       | `verifier/`             | 184 tests for BonaBlock Verify                                                                          |
| Program (LiteSVM, Rust) | `solana/tests-litesvm`  | 34 tests: every instruction, the challenge window, refunds, disputes, payee checks                      |
| Browser (Playwright)    | `e2e/`                  | Screens at 390, 768 and 1440 px, accessibility, no sideways scroll                                      |
| Live site (Playwright)  | `e2e/live/site.spec.ts` | Every public page and link, no failed API call, each test account signs in with one click               |

```bash
LIVE_BASE_URL=https://bonawork.vercel.app pnpm e2e:live site
```

### Program and its tests

Rust, the Solana CLI with `cargo-build-sbf` (CI uses v4.1.2):

```bash
cargo build-sbf --manifest-path solana/programs/bonawork/Cargo.toml --features localtest
(cd solana/tests-litesvm && cargo test -- --test-threads=4)
```

The `localtest` feature is for tests only; the
[deployment workflow](.github/workflows/solana-deploy.yml) builds the devnet
program without it.

### Environment for a deployment

| Variable                                                                                                         | Purpose                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                                   | Postgres (Neon or Supabase). Without it Vercel uses in-memory PGlite                                                                                                                            |
| `AUTH_SECRET`                                                                                                    | Session cookies, 32+ characters. Required in production                                                                                                                                         |
| `CRON_SECRET`                                                                                                    | Guards `/api/cron/watchdog` and `/api/ledger/retry`                                                                                                                                             |
| `SOLANA_RPC_URL`                                                                                                 | Devnet RPC (default: public devnet endpoint, rate limited)                                                                                                                                      |
| `BONAWORK_ADMIN_KEY`, `_MATCH_KEY`, `_DISPUTE_KEY`, `_FEEPAYER_KEY`, `_TREASURY_KEY`, `_KEEPER_KEY`              | Platform keys, base58 or JSON array. One per role, server-side only                                                                                                                             |
| `BONAWORK_DEMO_FUNDER_KEY`, `BONAWORK_DEMO_CONTRACTOR_KEY`, `BONAWORK_DEMO_REVIEWER_KEY`                         | Demo stand-ins until people sign with their own wallets                                                                                                                                         |
| `BONAWORK_REVIEWER_ADDRESS`                                                                                      | Optional registered reviewer wallet to name in new escrows                                                                                                                                      |
| `BONAWORK_DEMO_SUPPLIER_KEY`, `BONAWORK_DEMO_SCHOOL_KEY`                                                         | Demo supplier (Check 1 payee) and demo school (co-signs a reviewer change). On Vercel they must be set; key files are not read there                                                            |
| `NEXT_PUBLIC_POLLAR_API_KEY`                                                                                     | Pollar publishable key (test mode = devnet). Without it the funder sees only "Demo funder (devnet)"                                                                                             |
| `ELEVENLABS_API_KEY` (+ optional `ELEVENLABS_VOICE_ID`, `ELEVENLABS_TTS_MODEL`)                                  | "Speak to report" and read-aloud. Without it typing still works                                                                                                                                 |
| `AI_GATEWAY_API_KEY`                                                                                             | Bona AI suggestions (Repair Scout parts, extra reviewer checks). Without it the rules-only drafts are used                                                                                      |
| `NEXT_PUBLIC_API_SOURCE=live`                                                                                    | Screens call the real API                                                                                                                                                                       |
| `FIRECRAWL_API_KEY`                                                                                              | Invoice price check                                                                                                                                                                             |
| `BONAWORK_DEMO_MODE` (+ `BONAWORK_DEMO_CASES_PER_SESSION`, `_PER_IP_HOUR`, `_PER_HOUR`, `BONAWORK_DEMO_MIN_SOL`) | Guided demo at `/demo` (on unless `off`): a fresh sample case per browser, one-tap demo people, capped new cases (defaults 2 per browser, 3 per IP per hour, 10 per hour, pause below 0.05 SOL) |

Funding with Pollar: `POST /api/issues/:id/escrow/fund/wallet` creates the
escrow with the funder's Pollar wallet as funder; after the wallet sends,
`.../fund/wallet/confirm` reads the transfer back from Solana
(`verifyPollarFunding`) and only then activates. The reviewer's finished
checklist (Reviewer Copilot) is hashed by the server into `review_hash`, and
Bona Guardian checks the verify transaction against that hash. After Check 2
is verified, a case in `repair_claimed` becomes `verified`; nothing else
changes the case status.

Key files in `BONAWORK_KEYS_DIR` are read only outside production and outside
Vercel. Never commit keys. The Vercel cron runs the watchdog once a day (Hobby
limit); call `/api/cron/watchdog` with the secret more often from any scheduler.

## Built before vs during the hackathon

| When               | What                                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before (to 23 Nov) | The reporting and review app from Bona Chain / BonaBlock: reports, evidence, roles, school pages, work orders, invoices, three-way match, release gate, Bona AI explanations. That version wrote to Avalanche Fuji. |
| From 24 Nov        | The Anchor program and its 34 LiteSVM tests, the Solana client, Bona Guardian, the invoice price check (Firecrawl), the escrow adapter and the Escrow Watchdog, devnet bootstrap and demo-journey scripts.          |
| 27 to 29 Nov       | Case escrows in the database, the escrow API and cron, the fund / claim / verify / release screens, honest Solana copy, and the agent, voice and wallet integrations.                                               |

## Prize tracks

| Track              | Why it fits                                                                       | Source                                                                                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Best App           | One working path from a school report to a released check, on devnet              | [`src/features/escrow/`](src/features/escrow/), [`src/server/escrow/`](src/server/escrow/)                                                                              |
| South Africa local | School repairs, rand amounts, South African shop prices                           | [`src/server/price-check/`](src/server/price-check/), [`src/features/issues/`](src/features/issues/)                                                                    |
| DeFi               | Escrow released per check, with challenge window, refunds and disputes            | [program on `solana/escrow`](https://github.com/ChumaMike/bonawork/tree/solana/escrow/solana), [`src/solana/`](src/solana/), [`src/server/solana/`](src/server/solana/) |
| Pollar             | Funder wallet funding through the wallet seam                                     | [`src/features/agent/`](src/features/agent/), [`src/server/escrow/cases.ts`](src/server/escrow/cases.ts)                                                                |
| Agentic            | Fixed-rule keeper (Escrow Watchdog) and Bona Guardian; agents explain, never sign | [`src/features/agent/`](src/features/agent/), [`src/server/solana/keeper.ts`](src/server/solana/keeper.ts), [`src/solana/guardian/`](src/solana/guardian/)              |
| Firecrawl          | Invoice line prices checked against South African shops                           | [`src/server/price-check/firecrawl.ts`](src/server/price-check/firecrawl.ts)                                                                                            |
| ElevenLabs         | Voice                                                                             | [`src/server/voice/`](src/server/voice/), [`src/features/agent/`](src/features/agent/)                                                                                  |
| Supabase           | Postgres through Drizzle; point `DATABASE_URL` at Supabase Postgres               | [`database/schema.ts`](database/schema.ts), [`src/server/db/`](src/server/db/)                                                                                          |

## Limitations

A hackathon prototype with synthetic school data and test tokens. The program
checks signatures and payment conditions; it cannot tell on its own whether the
physical work happened. Reviewer independence and evidence quality remain
operational responsibilities. The program keeps an upgrade authority on devnet;
it is not immutable or independently audited. No production funds or real
school adoption are claimed.

## Repository map

```
src/app/          screens, and src/app/api/ route handlers
src/features/     screen groups (issues, escrow, procurement, verify, ...)
src/server/       auth, services, database, escrow, solana adapter, price check
src/solana/       BonaWork program client and Bona Guardian
database/         Drizzle schema and SQL migrations
scripts/solana/   bootstrap-devnet.ts, demo-journey.ts
config/           public devnet addresses
contracts/, verifier/   the earlier Avalanche (EVM) contracts and verifier, kept for reference
```

## Licence

MIT. See [LICENSE](LICENSE).
