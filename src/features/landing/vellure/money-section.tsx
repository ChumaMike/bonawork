import Link from "next/link";
import { LiveRepairs } from "@/features/workbench/home";
import { MoneyLine } from "@/features/workbench/money-line";
import { HOME_LINE } from "@/features/workbench/model";

/**
 * How money moves: the funder's rand locked on Solana, then released in two
 * parts, each only after an independent check. Sits under the hero so the
 * first scroll shows what BonaWork does with the money, then the repairs on
 * the line now.
 */
export function MoneySection() {
  return (
    <section className="vl-section" aria-labelledby="money-title">
      <div className="vl-wrap flex flex-col gap-10">
        <div className="vl-split-head">
          <div className="vl-head" data-align="left">
            <h2 id="money-title" className="vl-h2" data-reveal>
              Every rand waits for a check.
            </h2>
          </div>
          <p className="vl-lede" data-reveal>
            A funder locks the repair money on Solana. It moves in two parts: materials to
            the supplier, then labour to the contractor, each only after an independent
            reviewer has checked the work and the school has had time to object.
          </p>
        </div>
        <div data-reveal>
          <MoneyLine line={HOME_LINE} size="lg" label="How money moves" events={false} />
        </div>
        <div className="flex flex-wrap items-center gap-4" data-reveal>
          <Link href="/demo" className="vl-btn vl-btn-blue">
            Follow a repair
          </Link>
          <span className="text-sm text-muted">Solana devnet · test rand</span>
        </div>
        <div data-reveal>
          <LiveRepairs />
        </div>
      </div>
    </section>
  );
}
