import { Icon } from "@/components/ui/icon";

/**
 * Marks a walk-through school, so nobody mistakes it for a real one. Words and
 * an icon, not colour alone.
 */
export function DemoBadge({ sample }: { sample?: boolean }) {
  if (!sample) return null;
  return (
    <span
      data-testid="demo-badge"
      title="A made-up school for trying BonaWork. Its reports, people and money are not real."
      className="inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-dashed border-line-strong bg-sunken px-2.5 py-0.5 text-sm font-medium text-ink"
    >
      <Icon name="info" className="size-4" />
      Demo school
      <span className="sr-only">: made up, for trying BonaWork</span>
    </span>
  );
}
