import { ButtonLink } from "@/components/ui/button";

/** What does not belong in a report, and who to phone instead. Numbers checked 7 December 2026. */
const LINES = [
  { name: "Childline (free, 24 hours)", number: "116" },
  { name: "Police emergency", number: "10111" },
  { name: "Gender-Based Violence Command Centre", number: "0800 428 428" },
];

export function SafetyNumbers() {
  return (
    <ul className="flex flex-col">
      {LINES.map((line) => (
        <li
          key={line.number}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5 text-sm"
        >
          {line.name}
          <ButtonLink
            href={`tel:${line.number.replaceAll(" ", "")}`}
            variant="secondary"
            aria-label={`Call ${line.name} on ${line.number}`}
          >
            Call {line.number}
          </ButtonLink>
        </li>
      ))}
    </ul>
  );
}

export function SafetyNotice() {
  return (
    <aside
      aria-label="When not to use this form"
      data-testid="safety-notice"
      className="flex flex-col gap-2 rounded-2xl border-2 border-danger bg-surface p-4"
    >
      <p className="font-semibold">
        This form is for broken things. Do not use it to report abuse or violence, and do
        not name a child.
      </p>
      <p className="text-sm text-muted">
        The school can read every report. If someone is being hurt or is in danger, phone:
      </p>
      <SafetyNumbers />
    </aside>
  );
}
