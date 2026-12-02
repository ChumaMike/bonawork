import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { FunderBench } from "@/features/workbench/benches";
import { WorkShell } from "@/components/work-shell";

export const metadata: Metadata = { title: "Repairs to fund" };

export default function Page() {
  return (
    <ScreenBoundary>
      <WorkShell>
        <FunderBench />
      </WorkShell>
    </ScreenBoundary>
  );
}
