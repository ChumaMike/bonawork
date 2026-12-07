"use client";

import { Notice, Loading } from "@/components/ui/page";
import { Button } from "@/components/ui/button";
import { useQuery } from "@/data/use-query";
import { formatWhen } from "@/features/evidence/upload";
import type { Reconciliation } from "@/server/payments/rand/reconcile";

type Result = Reconciliation & { chainRead: boolean };

async function load(): Promise<Result> {
  const response = await fetch("/api/cron/reconcile", { cache: "no-store" });
  if (!response.ok) throw new Error("The records could not be compared.");
  return ((await response.json()) as { data: Result }).data;
}

/** For operators: where the partner's record, ours and Solana's do not agree. */
export function MoneyDifferences() {
  const { data, error, reload } = useQuery("money-differences", load);
  if (error) {
    return (
      <Notice tone="danger" icon="alert" title="The records could not be compared">
        <Button variant="secondary" onClick={reload}>
          Try again
        </Button>
      </Notice>
    );
  }
  if (!data) return <Loading />;
  return (
    <section className="flex flex-col gap-4" data-testid="money-differences">
      <h2 className="text-2xl tracking-tight">Test money: do the records agree?</h2>
      <p className="text-muted">
        Compared {formatWhen(data.at)}: {data.legs} partner steps and {data.escrows} test
        escrows{data.more ? " (the newest; there are more)" : ""}.
        {data.chainRead
          ? ""
          : " Solana is not set up here, so escrows were not compared."}
      </p>
      {data.differences.length === 0 ? (
        <p className="font-medium text-st-verified">No differences found.</p>
      ) : (
        <ul className="border-t border-line">
          {data.differences.map((d, i) => (
            <li key={i} className="border-b border-line py-3">
              <p>{d.what}</p>
              {d.repair ? <p className="text-sm text-muted">{d.repair}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
