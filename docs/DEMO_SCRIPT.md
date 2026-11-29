# Recording the BonaWork video

Checked on the live site on 29 Nov 2026: every step below was clicked on
bonawork.vercel.app, and the release was finalized on Solana devnet
([4PG8o…R563dG](https://explorer.solana.com/tx/4PG8oJPLANANXbaKKdiYWhdErT2ccpyQAQpThxLpQbB7PPuk9q1Q8XZbYz4tDDnzw33yewFJdP7Ya3nkb3R563dG?cluster=devnet)).

What to say over each shot is in [`VIDEO_SCRIPT.md`](VIDEO_SCRIPT.md).

Target length: about 2:30 after editing (3:00 at most). Record at 1440 px wide,
browser zoom 100%, one tab, no bookmarks bar. The waits marked **CUT** are
taken out in the edit, so you don't need to fill them.

## Before you press record

1. Open `https://bonawork.vercel.app/demo?guide=0` once (hides the step strip).
2. If a case is already open in this browser, scroll down and press
   **Start a new case**. You should land back at step 1.
3. Open a second tab on the
   [program on Solana Explorer](https://explorer.solana.com/address/5LkegW1dBfTL1Xiw2n15Rt99ZVcG4uipCjDH9bMiyEGY?cluster=devnet),
   then go back to the first tab.

## Shot list

| #   | Time      | Where you are                                 | What you press                                                                                                                            | Wait                                  | What to say (your own words)                                                                                                             |
| --- | --------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 0:00–0:20 | Home page, `bonawork.vercel.app`              | Nothing. Scroll slowly to "Every rand waits for a check."                                                                                 | –                                     | The problem: repair money for schools goes missing or is paid before the work is done.                                                   |
| 2   | 0:20–0:30 | Home page                                     | **Sign in** (top right)                                                                                                                   | 2 s                                   | Five people share one repair. One click signs in as each.                                                                                |
| 3   | 0:30–0:45 | `/sign-in`                                    | **Sign in as Nomvula**, then **Finish the report**, then **Send the report** (scroll down to it)                                          | 6 s, 5 s, 8 s **CUT**                 | Nomvula, the school admin, reports two leaking toilets. She doesn't name a price.                                                        |
| 4   | 0:45–1:00 | `/school`, "Check the contractor's quote"     | Point at the price lines, then **Confirm the job and prices**                                                                             | 6 s **CUT**                           | Each line is checked against South African shop prices. R3 000 materials, R2 000 labour.                                                 |
| 5   | 1:00–1:15 | `/school`                                     | **Switch to Naledi Dlamini**, then **Lock R5 000**                                                                                        | 7 s, 15 s **CUT**                     | Naledi, the funder, locks R5 000 on Solana. Who gets each part is fixed now and can't be changed.                                        |
| 6   | 1:15–1:25 | `/fund`                                       | **Switch to Themba Zulu**, then **Ask for Check 1** (scroll down to it)                                                                   | 8 s, 14 s **CUT**                     | Themba, the contractor, says the materials are on site. Asking is not enough.                                                            |
| 7   | 1:25–1:50 | `/jobs` (scroll up after the click)           | **Switch to Sipho Mokoena**, **Load checklist**, mark every item **Looks right** (10 items), **Finish review**, **Check the transaction** | 9 s, 8 s **CUT**                      | Sipho works for none of them. Bona Guardian reads the transaction before he signs: "Nothing wrong found". AI never signs.                |
| 8   | 1:50–1:55 | `/checks`                                     | **Sign and verify Check 1**                                                                                                               | 14 s **CUT**                          | He signs with his own key.                                                                                                               |
| 9   | 1:55–2:10 | `/checks`                                     | **Watch as the public**, then **Try to release it now** straight away                                                                     | 8 s                                   | Anyone can try to take the money early. The program on Solana refuses: `ChallengeWindowActive`.                                          |
| 10  | 2:10–2:20 | `/demo`, countdown                            | Wait for 0 s, then **Release R3 000 to the supplier**                                                                                     | up to 60 s **CUT**, then 15 s **CUT** | The school had 60 seconds to object (days in a real case). Now R3 000 goes to the supplier, not the contractor.                          |
| 11  | 2:20–2:35 | `/demo`, "Anyone can see the proof on Solana" | **See the release on Solana Explorer**                                                                                                    | 3 s                                   | Every step is a public transaction. Check 2 releases the R2 000 labour the same way.                                                     |
| 12  | 2:35–2:50 | Explorer tab, then home page                  | Nothing                                                                                                                                   | –                                     | Business line: funders pay a small fee on top, so the full repair amount reaches the work. Schools first, then clinics, water and roads. |

## If something goes wrong while recording

- **"Nothing for you right now"**: you are signed in as the wrong person.
  Press the **Switch to …** button under it.
- **A step looks stuck after a click**: scroll up. Some buttons sit low on the
  page and the new step appears above.
- **"You are watching the latest shared sample case instead"**: this browser
  has made too many new cases this hour. Use another browser profile, or keep
  going on the case you have.
- **To start over**: on `/demo`, scroll down and press **Start a new case**.

## Rehearsal mode

`https://bonawork.vercel.app/demo?guide=1` shows a strip with the step number
and a **Next step** button on every page. Use it to practise, then turn it off
with `?guide=0` before recording.
