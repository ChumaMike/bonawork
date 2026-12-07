import { formatDay } from "@/features/accounts/api";
import { WORK_TEXT, paymentText, rand, type Seat, type WorkCheck } from "./api";

const NAME = { 1: "Check 1: materials on site", 2: "Check 2: work done" } as const;

/** What the contractor has to show for each check. */
const PROOF = {
  1: "Photos of the materials at the school, with the delivery note or till slip.",
  2: "Photos of the finished work. The school also says it is finished.",
} as const;

const files = (n: number, who: string) =>
  `${n} ${n === 1 ? "file" : "files"} from ${who}`;

/** Both checks of a repair, said to the person looking. */
export function CheckLines({
  checks,
  kind,
}: {
  checks: [WorkCheck, WorkCheck];
  kind: Seat;
}) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {checks.map((c) => (
        <li
          key={c.check}
          className="flex flex-col gap-1.5 rounded-xl border border-line p-4 text-sm"
        >
          <p className="text-base font-semibold">{NAME[c.check]}</p>
          <p>{WORK_TEXT[c.work]}</p>
          {kind === "reviewer" ? null : (
            <p>
              {c.amountCents === null ? "" : `${rand(c.amountCents)}. `}
              {paymentText(c)}.
            </p>
          )}
          {c.late ? (
            <p className="font-semibold text-danger">This payment is late.</p>
          ) : c.payment === "payment_due" && c.payBy ? (
            <p>Pay by {formatDay(c.payBy)}.</p>
          ) : null}
          {["waiting", "asked", "fix_needed"].includes(c.work) && c.deadline ? (
            <p className="text-muted">Must pass by {formatDay(c.deadline)}.</p>
          ) : null}
          {c.work === "signed" && c.objectUntil && c.payment === "committed" ? (
            <p className="text-muted">
              The school can object until {formatDay(c.objectUntil)}.
            </p>
          ) : null}
          {kind === "contractor" && ["waiting", "fix_needed"].includes(c.work) ? (
            <p className="text-muted">
              Proof needed: {PROOF[c.check]} You have added {c.files.contractor}.
            </p>
          ) : null}
          {kind === "reviewer" ? (
            <p className="text-muted">
              {files(c.files.contractor, "the contractor")},{" "}
              {files(c.files.reviewer, "a reviewer")}.
            </p>
          ) : null}
          {c.fix && kind !== "funder" ? (
            <p className="rounded-xl bg-sunken p-3 break-words">
              <span className="font-semibold">To put right: </span>
              {c.fix.text}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
