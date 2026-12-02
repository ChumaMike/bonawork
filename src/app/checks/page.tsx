import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { ReviewerBench } from "@/features/workbench/benches";
import { WorkShell } from "@/components/work-shell";

export const metadata: Metadata = { title: "My checks" };

export default function Page() {
  return (
    <ScreenBoundary>
      <WorkShell>
        <ReviewerBench />
      </WorkShell>
    </ScreenBoundary>
  );
}
