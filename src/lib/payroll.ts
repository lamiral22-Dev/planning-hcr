import { fromZonedTime } from "date-fns-tz";
import { prisma } from "@/lib/prisma";
import { buildPayrollRow, type TimeEntryWithRelations } from "@/lib/export-utils";
import { APP_TIMEZONE } from "@/lib/time-utils";

/** Bornes du mois civil à Paris, fin exclue. */
export function payrollPeriod(year: number, month: number): { start: Date; end: Date } {
  const firstDay = (y: number, m: number) => fromZonedTime(`${y}-${String(m).padStart(2, "0")}-01T00:00:00`, APP_TIMEZONE);
  return {
    start: firstDay(year, month),
    end: month === 12 ? firstDay(year + 1, 1) : firstDay(year, month + 1),
  };
}

/** Pointages du mois : source unique de l'aperçu et du fichier exporté. */
export function loadPayrollEntries(period: { start: Date; end: Date }): Promise<TimeEntryWithRelations[]> {
  return prisma.timeEntry.findMany({
    where: { clockInTime: { gte: period.start, lt: period.end } },
    include: {
      user: { select: { id: true, matricule: true, firstName: true, lastName: true } },
      shift: { select: { id: true, startTime: true, endTime: true } },
    },
    orderBy: { clockInTime: "asc" },
  });
}

const ABSENCES = new Set(["ABSENT_INJUSTIFIE", "MALADIE", "VACANCES"]);

/** Totaux de l'aperçu, additionnés à partir des lignes réellement exportées. */
export function summarizePayroll(entries: TimeEntryWithRelations[]) {
  return {
    totalHours: entries.reduce((total, entry) => total + Number(buildPayrollRow(entry).Total_Heures), 0),
    totalAbsences: entries.filter((entry) => ABSENCES.has(entry.qualification)).length,
    totalEmployees: new Set(entries.map((entry) => entry.userId)).size,
  };
}
