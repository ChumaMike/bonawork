"use client";

import { useParams } from "next/navigation";
import { SchoolReportScreen } from "./workspace-screen";

export function SchoolReportPage() {
  const { id } = useParams<{ id: string }>();
  return <SchoolReportScreen id={id} />;
}
