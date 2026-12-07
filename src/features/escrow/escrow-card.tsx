"use client";

import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";

/** On the case page: the way to the repair's checks and its money. */
export function EscrowCard({
  issueId,
  role,
  bank,
}: {
  issueId: string;
  role: string | null;
  /** A real school's repair: the funder pays by bank. */
  bank: boolean;
}) {
  return (
    <Card data-testid="escrow-card" className="flex flex-col gap-3">
      <h2 className="text-xl">Repair money</h2>
      <p className="text-sm text-muted">
        {bank
          ? "A funder pays the contractor straight from their bank, after two independent checks: materials on site, then work done. BonaWork never holds the money."
          : "Test rand held in an escrow on Solana devnet, released after two independent checks: materials on site, then work done."}
      </p>
      <ButtonLink
        href={`/issues/${issueId}/escrow`}
        variant={role === "buyer" ? "primary" : "secondary"}
        className="w-full"
      >
        {role === "buyer"
          ? "Fund this repair"
          : bank
            ? "See the steps"
            : "See the escrow"}
        <Icon name="arrowRight" className="size-5" />
      </ButtonLink>
    </Card>
  );
}
