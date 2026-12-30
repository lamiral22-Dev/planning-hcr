import { ExportsView } from "@/components/features/manager/exports/exports-view";
import { loadPayrollEntries, payrollPeriod, summarizePayroll } from "@/lib/payroll";
import { loadPendingClockings } from "@/lib/pending-clockings";
import { toAppTime } from "@/lib/time-utils";

export const dynamic = "force-dynamic";

export default async function ManagerExportsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; year?: string }>;
}) {
  const params = await searchParams;
  const now = new Date();
  const today = toAppTime(now);
  const requestedMonth = Number(params.month);
  const requestedYear = Number(params.year);
  const month = Number.isInteger(requestedMonth) && requestedMonth >= 1 && requestedMonth <= 12
    ? requestedMonth : today.getMonth() + 1;
  const year = Number.isInteger(requestedYear) && requestedYear >= 2020 && requestedYear <= 2100
    ? requestedYear : today.getFullYear();

  const period = payrollPeriod(year, month);
  const [entries, pending] = await Promise.all([loadPayrollEntries(period), loadPendingClockings(now, period)]);

  return (
    <ExportsView
      month={month}
      year={year}
      summary={summarizePayroll(entries)}
      pendingCount={pending.entries.length + pending.unclocked.length}
    />
  );
}
