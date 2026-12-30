import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { FORGOTTEN_CLOCK_OUT_HOURS, isCoveredByEntry, plannedBlockEnd } from "@/lib/clocking";

/**
 * Tout ce que le manager doit encore trancher : pointages en écart, fins de service oubliées et
 * services terminés sans pointage. Une ligne disparaît dès qu'elle est arbitrée.
 */
export async function loadPendingClockings(now: Date, period?: { start: Date; end: Date }) {
  const inPeriod = period ? { gte: period.start, lt: period.end } : undefined;
  const forgottenBefore = new Date(now.getTime() - FORGOTTEN_CLOCK_OUT_HOURS * 60 * 60 * 1000);
  const entryWhere: Prisma.TimeEntryWhereInput = {
    arbitratedAt: null,
    clockInTime: inPeriod,
    OR: [
      { qualification: { not: "CONFORME" }, rawClockOutTime: { not: null } },
      { rawClockOutTime: null, clockInTime: { lt: forgottenBefore } },
    ],
  };
  const [entries, unclocked] = await Promise.all([
    prisma.timeEntry.findMany({ where: entryWhere, include: { user: true, shift: true }, orderBy: { clockInTime: "asc" } }),
    prisma.shift.findMany({
      where: {
        // Un accord resté sans réponse n'efface pas la question : la personne est-elle venue ?
        status: { in: ["PUBLIE", "EN_ATTENTE_DEROGATION"] },
        startTime: inPeriod,
        endTime: { lte: now },
        timeEntries: { none: {} },
      },
      include: { user: true },
      orderBy: { startTime: "asc" },
    }),
  ]);

  // Un pointage peut couvrir plusieurs services qui se suivent : on relit ceux des mêmes personnes.
  const userIds = [...new Set([...unclocked, ...entries].map((item) => item.userId))];
  const dates = [...unclocked.map((shift) => shift.startTime), ...entries.map((entry) => entry.clockInTime)].map(Number);
  if (dates.length === 0) return { entries: [], unclocked: [] };
  const around = { gte: new Date(Math.min(...dates) - 86_400_000), lte: new Date(Math.max(...dates) + 86_400_000) };
  const [nearbyEntries, nearbyShifts] = await Promise.all([
    prisma.timeEntry.findMany({ where: { userId: { in: userIds }, clockInTime: around } }),
    prisma.shift.findMany({ where: { userId: { in: userIds }, status: "PUBLIE", startTime: around } }),
  ]);

  return {
    entries: entries.map((entry) => ({
      ...entry,
      plannedEnd: entry.shift
        ? plannedBlockEnd(entry.shift, nearbyShifts.filter((shift) => shift.userId === entry.userId))
        : null,
    })),
    unclocked: unclocked.filter((shift) =>
      !isCoveredByEntry(shift, nearbyEntries.filter((entry) => entry.userId === shift.userId))),
  };
}
