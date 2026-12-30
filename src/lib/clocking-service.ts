import type { Prisma, TimeEntry } from "@prisma/client";
import {
  findShiftToClock,
  isCoveredByEntry,
  isForgottenClockOut,
  plannedBlockEnd,
  qualifyClocking,
} from "@/lib/clocking";
import { roundClockOutTime } from "@/lib/hcr-rules";

/**
 * Pointage d'une personne déjà identifiée, dans une transaction où sa ligne User est verrouillée.
 * Le serveur fixe seul l'heure et le service concerné. Ce module n'est pas une action serveur :
 * il ne peut être atteint que par la tablette, après vérification du code.
 */
type Result = { success: true; data: TimeEntry } | { success: false; error: string; code: string };

async function clockingContext(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const from = new Date(now.getTime() - 36 * 60 * 60 * 1000);
  const to = new Date(now.getTime() + 36 * 60 * 60 * 1000);
  const [shifts, entries] = await Promise.all([
    tx.shift.findMany({
      where: { userId, status: "PUBLIE", startTime: { gte: from, lte: to } },
      orderBy: { startTime: "asc" },
    }),
    tx.timeEntry.findMany({
      where: { userId, clockInTime: { gte: from } },
      include: { shift: true },
      orderBy: { clockInTime: "desc" },
    }),
  ]);
  const active = entries.find((entry) =>
    !entry.rawClockOutTime && !entry.arbitratedAt && !isForgottenClockOut(entry, now)) ?? null;
  const clocked = new Set(entries.map((entry) => entry.shiftId));
  return {
    active,
    plannedEnd: active?.shift ? plannedBlockEnd(active.shift, shifts) : null,
    shiftToClock: findShiftToClock(
      shifts.filter((shift) => !clocked.has(shift.id) && !isCoveredByEntry(shift, entries)), now),
  };
}

export interface ClockingStatus {
  active: { clockInTime: Date; plannedEnd: Date | null } | null;
  shiftToClock: { startTime: Date; endTime: Date } | null;
}

export async function clockingStatus(tx: Prisma.TransactionClient, userId: string, now: Date): Promise<ClockingStatus> {
  const { active, plannedEnd, shiftToClock } = await clockingContext(tx, userId, now);
  return {
    active: active ? { clockInTime: active.clockInTime, plannedEnd } : null,
    shiftToClock: shiftToClock ? { startTime: shiftToClock.startTime, endTime: shiftToClock.endTime } : null,
  };
}

/**
 * Prise de poste. Sans service prévu, le pointage est accepté (le temps travaillé doit toujours être
 * enregistré) puis soumis au manager. Un seul pointage ouvert à la fois.
 */
export async function startService(tx: Prisma.TransactionClient, userId: string, deviceId: string, now: Date): Promise<Result> {
  const { active, shiftToClock } = await clockingContext(tx, userId, now);
  if (active) return { success: false, error: "Votre service est déjà commencé.", code: "ALREADY_OPEN" };

  const entry = await tx.timeEntry.create({
    data: { userId, shiftId: shiftToClock?.id ?? null, clockInTime: now, qualification: "CONFORME" },
  });
  await tx.auditLog.create({
    data: {
      action: "CLOCK_IN", tableName: "TimeEntry", recordId: entry.id, userId, timestamp: now,
      payloadNew: { ...entry, kioskDeviceId: deviceId } as unknown as Prisma.InputJsonValue,
    },
  });
  return { success: true, data: entry };
}

/** Fin de service : arrondi au quart d'heure, et motif obligatoire dès que les heures diffèrent du planning. */
export async function endService(
  tx: Prisma.TransactionClient, userId: string, deviceId: string, now: Date, reason?: string,
): Promise<Result> {
  const { active, plannedEnd } = await clockingContext(tx, userId, now);
  if (!active) {
    return { success: false, error: "Aucun service en cours. Si vous avez oublié de pointer, prévenez votre manager.", code: "NOT_OPEN" };
  }
  const planned = active.shift && plannedEnd ? { start: active.shift.startTime, end: plannedEnd } : null;
  const qualification = qualifyClocking({ start: active.clockInTime, end: now }, planned);
  if (qualification !== "CONFORME" && !reason) {
    return { success: false, error: "Un motif est obligatoire : vos heures diffèrent du planning.", code: "REASON_REQUIRED" };
  }

  const updated = await tx.timeEntry.update({
    where: { id: active.id },
    data: {
      rawClockOutTime: now,
      roundedClockOutTime: roundClockOutTime(now, 15, "nearest"),
      qualification,
      discrepancyReason: reason ?? null,
    },
  });
  await tx.auditLog.create({
    data: {
      action: "CLOCK_OUT", tableName: "TimeEntry", recordId: updated.id, userId, timestamp: now,
      payloadOld: active as unknown as Prisma.InputJsonValue,
      payloadNew: { ...updated, kioskDeviceId: deviceId } as unknown as Prisma.InputJsonValue,
    },
  });
  return { success: true, data: updated };
}
