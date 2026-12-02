import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { SchoolBench } from "@/features/workbench/benches";
import { WorkShell } from "@/components/work-shell";

export const metadata: Metadata = { title: "Our school" };

export default function Page() {
  return (
    <ScreenBoundary>
      <WorkShell>
        <SchoolBench />
      </WorkShell>
    </ScreenBoundary>
  );
}
