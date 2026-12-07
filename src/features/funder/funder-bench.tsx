"use client";

import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { reportHref } from "@/features/repairs/api";
import { CheckLines } from "@/features/repairs/check-lines";
import { WorkBench, type Group } from "@/features/repairs/work-bench";

const GROUPS: Group[] = [
  {
    id: "your-move",
    title: "Waiting for you",
    has: (r) => r.yourMove && r.yours === "funder",
  },
  {
    id: "objections",
    title: "The school objected",
    has: (r) => r.yours === "funder" && r.stage === "disputed",
  },
  {
    id: "other-repairs",
    title: "Repairs you are funding",
    has: (r) =>
      r.yours === "funder" &&
      !["finished", "refunded", "closed", "ended"].includes(r.stage),
  },
  {
    id: "open-repairs",
    title: "Repairs that need a funder",
    has: (r) => r.yours === null,
  },
  {
    id: "verified",
    title: "Finished and independently verified",
    has: (r) => r.stage === "finished",
  },
  { id: "done", title: "Stopped", has: () => true },
];

export function FunderBench() {
  return (
    <WorkBench
      kind="funder"
      title="Repairs to fund"
      lead="Each repair has two checks. An independent reviewer signs each one before its money is due."
      empty="Nothing to fund right now. A repair shows here once a school has confirmed its prices."
      groups={GROUPS}
      tools={
        <ButtonLink
          href="/fund/summary"
          variant="secondary"
          size="sm"
          className="self-start"
        >
          My funding summary
        </ButtonLink>
      }
    >
      {(repair) =>
        repair.yours === "funder" ? (
          <>
            {repair.checks ? <CheckLines checks={repair.checks} kind="funder" /> : null}
            <Link
              href={reportHref(repair.id)}
              className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-brand-strong underline"
            >
              Report to print
            </Link>
          </>
        ) : null
      }
    </WorkBench>
  );
}
