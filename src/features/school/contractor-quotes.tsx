import { QuotePanel } from "@/features/quotes/quote-panel";
import type { SchoolReport } from "@/server/reports/school-workspace";

/** The contractor's quotes, on the school's page for a report. */
export function ContractorQuotes({
  report,
  onChange,
}: {
  report: SchoolReport;
  onChange?: () => Promise<void> | void;
}) {
  return <QuotePanel repairId={report.id} onChange={onChange} />;
}
