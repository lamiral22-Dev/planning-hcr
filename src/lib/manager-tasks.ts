import { cache } from "react";
import { addDays, startOfWeek, subDays } from "date-fns";
import { prisma } from "@/lib/prisma";
import { loadPendingClockings } from "@/lib/pending-clockings";
import { appDayKey, formatAppDay, formatAppTime, fromAppTime, toAppTime } from "@/lib/time-utils";

const WEEKS_AHEAD = 5;

interface StaffedSlot { id: string; name: string; closedDays: number[]; requiredCount: number }

/** Places restant à pourvoir, jour par jour, d'aujourd'hui à la fin de la période (jours au format yyyy-MM-dd). */
export function findOpenPlaces(
  slots: StaffedSlot[],
  shifts: { slotId: string | null; startTime: Date }[],
  closures: { slotId: string; date: Date; isClosed: boolean }[],
  days: string[],
) {
  const staffed = new Map<string, number>();
  for (const shift of shifts) {
    const key = `${shift.slotId}:${appDayKey(shift.startTime)}`;
    staffed.set(key, (staffed.get(key) ?? 0) + 1);
  }
  const overrides = new Map(closures.map((closure) => [`${closure.slotId}:${closure.date.toISOString().slice(0, 10)}`, closure.isClosed]));
  return days.flatMap((day) => {
    const weekday = ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    return slots.flatMap((slot) => {
      const key = `${slot.id}:${day}`;
      if (overrides.get(key) ?? slot.closedDays.includes(weekday)) return [];
      const missing = slot.requiredCount - (staffed.get(key) ?? 0);
      return missing > 0 ? [{ day, slotName: slot.name, missing }] : [];
    });
  });
}

/** Ce qui attend une décision du manager. Partagé, dans une même page, avec la pastille du menu. */
export const loadDecisions = cache(async () => {
  const [clockings, swaps, leaves] = await Promise.all([
    loadPendingClockings(new Date()),
    prisma.shiftSwap.findMany({
      where: { status: "EN_ATTENTE_MANAGER" },
      include: {
        shift: true,
        requester: { select: { firstName: true, lastName: true } },
        targetUser: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.leaveRequest.findMany({
      where: { status: "EN_ATTENTE" },
      include: { user: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  return { clockings, swaps, leaves, count: clockings.entries.length + clockings.unclocked.length + swaps.length + leaves.length };
});

/** Ce qui reste à organiser ou à attendre sur les cinq prochaines semaines. */
export async function loadPlanningFollowUp(now = new Date()) {
  const today = toAppTime(now);
  const monday = startOfWeek(today, { weekStartsOn: 1 });
  const end = fromAppTime(addDays(monday, WEEKS_AHEAD * 7));
  const [shifts, slots, closures, refusals] = await Promise.all([
    prisma.shift.findMany({
      where: { status: { not: "ANNULE" }, endTime: { gt: fromAppTime(new Date(today.getFullYear(), today.getMonth(), today.getDate())) }, startTime: { lt: end } },
      select: {
        slotId: true, startTime: true, endTime: true, status: true, acknowledgedAt: true,
        user: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { startTime: "asc" },
    }),
    prisma.restaurantSlot.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
    prisma.restaurantClosure.findMany({ where: { date: { gte: new Date(`${appDayKey(now)}T00:00:00Z`) } } }),
    prisma.auditLog.findMany({
      where: { action: "DEROGATION_REFUSED", timestamp: { gte: subDays(now, 14) } },
      include: { user: { select: { firstName: true, lastName: true } } },
      orderBy: { timestamp: "desc" },
    }),
  ]);
  const weekOf = (date: Date | string) => appDayKey(fromAppTime(startOfWeek(toAppTime(new Date(date)), { weekStartsOn: 1 })));
  const upcoming = shifts.filter((shift) => shift.endTime > now);

  const drafts = new Map<string, number>();
  const unsigned = new Map<string, { name: string; count: number }>();
  for (const shift of upcoming) {
    if (shift.status === "BROUILLON") drafts.set(weekOf(shift.startTime), (drafts.get(weekOf(shift.startTime)) ?? 0) + 1);
    if (shift.status === "PUBLIE" && !shift.acknowledgedAt) {
      const name = `${shift.user.firstName} ${shift.user.lastName}`;
      unsigned.set(shift.user.id, { name, count: (unsigned.get(shift.user.id)?.count ?? 0) + 1 });
    }
  }
  // Une semaine encore vide n'est pas « à compléter » : elle n'est pas commencée.
  const startedWeeks = new Set(shifts.map((shift) => weekOf(shift.startTime)));
  const days = Array.from({ length: WEEKS_AHEAD * 7 }, (_, index) => appDayKey(fromAppTime(addDays(monday, index))))
    .filter((day) => day > appDayKey(now) && startedWeeks.has(weekOf(`${day}T12:00:00Z`)));

  return {
    drafts: [...drafts].map(([week, count]) => ({ week, count })),
    openPlaces: findOpenPlaces(slots, shifts, closures, days).map((place) => ({
      ...place, week: weekOf(`${place.day}T12:00:00Z`), label: formatAppDay(`${place.day}T12:00:00Z`),
    })),
    waitingAgreements: upcoming.filter((shift) => shift.status === "EN_ATTENTE_DEROGATION").map((shift) => ({
      name: `${shift.user.firstName} ${shift.user.lastName}`,
      label: `${formatAppDay(shift.startTime)}, ${formatAppTime(shift.startTime)} - ${formatAppTime(shift.endTime)}`,
      week: weekOf(shift.startTime),
    })),
    unsigned: [...unsigned.values()],
    refusals: refusals.map((log) => {
      const refused = log.payloadOld as { startTime: string; endTime: string };
      const outcome = log.payloadNew as { status: string; startTime: string; endTime: string; derogationComment: string | null };
      return {
        id: log.id,
        employee: log.user ? `${log.user.firstName} ${log.user.lastName}` : "Salarié supprimé",
        refused: `${formatAppDay(refused.startTime)}, ${formatAppTime(refused.startTime)} - ${formatAppTime(refused.endTime)}`,
        restored: outcome.status === "PUBLIE"
          ? `${formatAppDay(outcome.startTime)}, ${formatAppTime(outcome.startTime)} - ${formatAppTime(outcome.endTime)}` : null,
        comment: outcome.derogationComment,
      };
    }),
  };
}

export type PlanningFollowUp = Awaited<ReturnType<typeof loadPlanningFollowUp>>;
