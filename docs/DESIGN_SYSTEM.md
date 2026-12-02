# How BonaWork screens are built

The rules behind the screens, so a new screen matches the others. The values
live in `src/app/globals.css`; this page says how to use them. Colours and
fonts were fixed by the owner on 27 November 2026 and are not to change
without their say.

## Colour

| Token                                                       | Use                                              |
| ----------------------------------------------------------- | ------------------------------------------------ |
| `ink` `#040409`                                             | Text, the dark header band on public pages       |
| `canvas` `#fbfbfb`, `surface` `#ffffff`, `sunken` `#f2f2f2` | Page, panels, wells                              |
| `muted` `#505156`                                           | Secondary text. Never lighter than this on white |
| `line` `#e6e6e8`, `line-strong` `#8b8c91`                   | Dividers; field borders                          |
| `brand` `#0346ff`, `brand-soft` `#e9eeff`                   | The one main action on a screen; "now"           |
| `accent` `#8a5a00` on `accent-soft` `#fbeed2`               | Waiting on someone                               |
| `st-verified` `#17794a` on `#e1f3e8`                        | Done, released, verified                         |
| `danger` `#b3261e` on `danger-soft` `#fbe6e3`               | An objection, a refusal, an ended check          |

Colour never carries meaning alone: a state always has words beside it.

## Type

Inter Tight for text, Bricolage Grotesque for the wordmark. Sizes come from
the scale only (`text-xs` to `text-6xl`, which grow a little with the screen).
No hand-set sizes: `text-[0.95rem]` is `text-sm`.

- Page title: `text-4xl`, bold, tight.
- Section title: `text-xl`, semibold.
- A step or a form title: `text-lg` or `text-xl`, semibold.
- Body: `text-base`. Supporting lines: `text-sm text-muted`.

## Corners

Three sizes and no others:

- 12 px (`rounded-xl`, also `rounded-lg`, `rounded-md`): fields, rows, small panels.
- 20 px (`rounded-2xl`): panels and forms.
- Full round (`rounded-full`): pills, counts and buttons.

## Layout

- **Public pages** (home, a public case, schools): the line layout with the
  dark band under the header.
- **Signed-in real accounts**: the work shell (`src/components/work-shell.tsx`).
  A rail down the left from 1024 px, a bar along the bottom below that. Both
  hold the same places with a count where something is waiting. The header
  holds only the logo and the account.
- **A repair** (`src/features/escrow/repair-steps.tsx`): four steps down a
  line, in the order they happen. The live step is open with its photos, any
  objection and the one action that belongs to the person looking. The others
  open on a tap.
- **The walk-through** keeps the site header and its own role pages.

Every signed-in page is checked at 320, 360, 390, 768, 1024, 1280 and 1440 px
for sideways overflow (`widths` check, see `docs/TESTING_PILOT.md`).

## Words

One word per thing, on every screen:

| Say                          | Not                                           |
| ---------------------------- | --------------------------------------------- |
| waiting time                 | challenge window                              |
| repair money, money locked   | escrow (except where Solana is named)         |
| ask for a check              | claim                                         |
| signed by the reviewer       | verified (for one check)                      |
| the school objected          | dispute opened                                |
| funder, contractor, reviewer | buyer, supplier, independent reviewer         |
| test rand, Solana devnet     | (always said where money shows; never "paid") |

Plain sentences. A button says what it does ("Assign reviewer", "Object to
Check 1"). An error says what happened and what to do next.

## Parts

- **Button**: `Button`, `ButtonLink`. One `primary` per screen or step;
  `secondary` for the rest; `danger` only for an objection, a refund or a
  suspension. Minimum height 44 px.
- **Field**: the `control` class (`src/features/accounts/form.ts`) with a
  visible label above. Help text below in `text-sm text-muted`.
- **Row**: a list is a `ul` with a top border and `border-b` rows. Title in
  semibold, one supporting line in muted, actions at the right or below.
- **State pill**: rounded-full, soft background, the state in words.
- **Step**: `Step` in `repair-steps.tsx`.
- **One-time link**: brand border on `brand-soft`, with a copy button.
- **Notice**: a 2 px `line-strong` border on `surface`, for something the
  person must know before going on (an account waiting for approval).

## States every screen has

- Loading: a line of muted text with `role="status"`, where the content will be.
- Empty: one sentence that says what will appear and what starts it.
- Error: `role="alert"` in `danger`, saying what failed and what to do.
- Refused: the server's own sentence, shown as it is.
- Done: the screen changes to show the new state; no toast needed.

## Not done yet

- One shared row component. The rows look alike but are written per list.
- Loading, empty and error are written per screen, not from one component.
- Dark mode. The app is light only.
- The walk-through's role pages and the public pages have not been through
  this pass beyond the shared sizes.
