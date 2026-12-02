import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { EscrowScreen } from "@/features/escrow/repair-steps";
import { WorkShell } from "@/components/work-shell";

export const metadata: Metadata = { title: "Escrow" };

export default function Page() {
  return (
    <ScreenBoundary>
      <WorkShell>
        <EscrowScreen />
      </WorkShell>
    </ScreenBoundary>
  );
}
