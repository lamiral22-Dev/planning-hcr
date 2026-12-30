"use server";

import { prisma } from "@/lib/prisma";
import { refreshViews } from "@/lib/refresh-views";
import { getCurrentUser, requireUserWithRoles } from "@/lib/auth";
import {
  ArbitrateTimeEntrySchema,
  type ArbitrateTimeEntryInput,
  MissedClockInSchema,
  ClockOutInputSchema,
  OperationalStatusSchema,
  type MissedClockInInput,
} from "@/schemas/validations";
import { roundClockOutTime } from "@/lib/hcr-rules";
import {
  findShiftToClock,
  isCoveredByEntry,
  isForgottenClockOut,
  plannedBlockEnd,
  qualifyClocking,
} from "@/lib/clocking";
import type { Prisma } from "@prisma/client";

export type ActionResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string; code?: string; fieldErrors?: Record<string, string[]> };

/**
 * Services publiés du salarié autour de maintenant, avec ses pointages de la même période.
 */
async function clockingContext(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const from = new Date(now.getTime() - 36 * 60 * 60 * 1000);
  const to = new Date(now.getTime() + 36 * 60 * 60 * 1000);
  const [shifts, entries] = await Promise.all([
    tx.shift.findMany({
      where: { userId, status: "PUBLIE", startTime: { gte: from, lte: to } },
      orderBy: { startTime: "asc" },
    }),
    tx.timeEntry.findMany({ where: { userId, clockInTime: { gte: from } } }),
  ]);
  return { shifts, entries };
}

/**
 * Prise de poste du salarié connecté.
 *  - Horodatage système strict : aucune heure ni aucun service envoyé par le client n'est accepté.
 *  - Le serveur rattache lui-même le service publié du moment. Sans service prévu, le pointage est
 *    accepté (le temps travaillé doit toujours être enregistré) puis soumis à l'arbitrage du manager.
 *  - Un seul pointage ouvert à la fois.
 */
export async function clockIn(): Promise<ActionResult> {
  try {
    refreshViews();
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "UNAUTHORIZED", code: "UNAUTHORIZED" };
    }

    const now = new Date();
    return await prisma.$transaction(async (tx) => {
      // Verrou : deux appuis simultanés ne doivent pas créer deux pointages.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      const { shifts, entries } = await clockingContext(tx, user.id, now);
      const open = entries.find((entry) => !entry.rawClockOutTime && !entry.arbitratedAt && !isForgottenClockOut(entry, now));
      if (open) {
        return { success: false, error: "Votre service est déjà commencé.", code: "ALREADY_OPEN" };
      }

      const clocked = new Set(entries.map((entry) => entry.shiftId));
      const shift = findShiftToClock(
        shifts.filter((item) => !clocked.has(item.id) && !isCoveredByEntry(item, entries)),
        now,
      );
      const entry = await tx.timeEntry.create({
        data: { userId: user.id, shiftId: shift?.id ?? null, clockInTime: now, qualification: "CONFORME" },
      });
      await tx.auditLog.create({
        data: {
          action: "CLOCK_IN",
          tableName: "TimeEntry",
          recordId: entry.id,
          userId: user.id,
          payloadNew: entry as unknown as Prisma.InputJsonValue,
          timestamp: now,
        },
      });
      return { success: true, data: entry };
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

/**
 * Fin de service du salarié connecté.
 *  - Horodatage système strict et arrondi au quart d'heure.
 *  - Comparaison au planning : tout écart exige un motif et part à l'arbitrage du manager.
 */
export async function clockOut(input: {
  timeEntryId: string;
  discrepancyReason?: string;
}): Promise<ActionResult> {
  try {
    refreshViews();
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "UNAUTHORIZED", code: "UNAUTHORIZED" };
    }
    input = ClockOutInputSchema.parse(input);

    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "TimeEntry" WHERE id = ${input.timeEntryId} FOR UPDATE`;
      const currentEntry = await tx.timeEntry.findUnique({
        where: { id: input.timeEntryId },
        include: { shift: true },
      });
      if (!currentEntry) return { success: false, error: "Pointage introuvable", code: "NOT_FOUND" };
      if (currentEntry.userId !== user.id) {
        return { success: false, error: "Accès refusé", code: "FORBIDDEN" };
      }
      if (currentEntry.rawClockOutTime != null || currentEntry.arbitratedAt != null) {
        return { success: false, error: "Ce pointage a déjà été clôturé.", code: "ALREADY_CLOSED" };
      }
      const now = new Date();
      if (isForgottenClockOut(currentEntry, now)) {
        return {
          success: false,
          error: "Cette fin de service a été oubliée. Votre manager doit la régulariser.",
          code: "FORGOTTEN_CLOCK_OUT",
        };
      }

      const { shifts } = await clockingContext(tx, user.id, now);
      const planned = currentEntry.shift
        ? { start: currentEntry.shift.startTime, end: plannedBlockEnd(currentEntry.shift, shifts) }
        : null;
      const qualification = qualifyClocking({ start: currentEntry.clockInTime, end: now }, planned);
      const reason = input.discrepancyReason?.trim() || null;
      if (qualification !== "CONFORME" && !reason) {
        return {
          success: false,
          error: "Un motif est obligatoire : vos heures diffèrent du planning.",
          code: "REASON_REQUIRED",
        };
      }

      const updated = await tx.timeEntry.update({
        where: { id: currentEntry.id },
        data: {
          rawClockOutTime: now,
          roundedClockOutTime: roundClockOutTime(now, 15, "nearest"),
          qualification,
          discrepancyReason: reason,
        },
      });
      await tx.auditLog.create({
        data: {
          action: "CLOCK_OUT",
          tableName: "TimeEntry",
          recordId: updated.id,
          userId: user.id,
          payloadOld: currentEntry as unknown as Prisma.InputJsonValue,
          payloadNew: updated as unknown as Prisma.InputJsonValue,
          timestamp: now,
        },
      });

      return { success: true, data: updated };
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

/**
 * Création d'imprévus sans pointage (Absence injustifiée, maladie, congés).
 * Règle impérative : Le salarié n'ayant pas déclenché de pointage, le manager
 * (un retard n'est pas une absence : il se saisit avec les heures réelles, via recordMissedClockIn)
 * génère un TimeEntry à 0 heure (clockInTime = shift.startTime, clockOut = shift.startTime) tracé dans AuditLog.
 * RBAC : MANAGER ou SUPER_ADMIN.
 */
export async function recordOperationalStatus(
  shiftId: string,
  qualification: "ABSENT_INJUSTIFIE" | "MALADIE" | "VACANCES",
  reason?: string
): Promise<ActionResult> {
  try {
    refreshViews();
    const manager = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    ({ shiftId, qualification, reason } = OperationalStatusSchema.parse({ shiftId, qualification, reason }));

    const shift = await prisma.shift.findUnique({
      where: { id: shiftId },
    });

    if (!shift) {
      return { success: false, error: "Shift introuvable", code: "NOT_FOUND" };
    }

    const timestamp = new Date();

    // TimeEntry à 0 heure (clockInTime = shift.startTime, rawClockOutTime = shift.startTime)
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Shift" WHERE id = ${shift.id} FOR UPDATE`;
      if (await tx.timeEntry.findFirst({ where: { shiftId: shift.id } })) return null;
      const entry = await tx.timeEntry.create({
        data: {
          shiftId: shift.id,
          userId: shift.userId,
          clockInTime: shift.startTime,
          rawClockOutTime: shift.startTime,
          roundedClockOutTime: shift.startTime,
          qualification,
          discrepancyReason: reason ?? null,
          managerId: manager.id,
          arbitrationReason: reason ?? `Statut opérationnel: ${qualification}`,
          arbitratedAt: timestamp,
        },
      });

      await tx.auditLog.create({
        data: {
          action: "OPERATIONAL_STATUS_RECORDED",
          tableName: "TimeEntry",
          recordId: entry.id,
          userId: manager.id,
          payloadNew: entry as unknown as Prisma.InputJsonValue,
          timestamp,
        },
      });

      return entry;
    });

    if (!result) {
      return {
        success: false,
        error: "Ce service a déjà un pointage : utilisez « Rectifier ».",
        code: "HAS_TIME_ENTRY",
      };
    }
    return { success: true, data: result };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

/**
 * Régularisation d'un oubli de pointage avec saisie des heures effectives et motif obligatoire.
 * Règles impératives :
 *  - RBAC : MANAGER ou SUPER_ADMIN.
 *  - Anti-collision : Vérifie si un TimeEntry existe déjà pour ce shiftId afin d'éviter les erreurs de contrainte.
 *  - Si un pointage existe déjà, met à jour les champs de correction et de motif.
 *  - Arrondi automatique au quart d'heure sur l'heure de fin réelle.
 *  - Qualification selon le planning : CONFORME, RETARD (avec les heures réellement travaillées) ou HEURES_MODIFIEES.
 *  - Enregistrement dans une transaction atomique avec AuditLog.
 */
export async function recordMissedClockIn(
  input: MissedClockInInput
): Promise<ActionResult> {
  try {
    refreshViews();
    const manager = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    const validated = MissedClockInSchema.parse(input);

    const shift = await prisma.shift.findUnique({
      where: { id: validated.shiftId },
    });

    if (!shift) {
      return { success: false, error: "Shift introuvable", code: "NOT_FOUND" };
    }

    const roundedClockOut = roundClockOutTime(validated.actualEndTime, 15, "nearest");

    const qualification = qualifyClocking(
      { start: validated.actualStartTime, end: validated.actualEndTime },
      { start: shift.startTime, end: shift.endTime },
    );

    const timestamp = new Date();

    const result = await prisma.$transaction(async (tx) => {
      // Vérification anti-collision : existe-t-il déjà un TimeEntry lié à ce shift ?
      const existingEntry = await tx.timeEntry.findFirst({
        where: { shiftId: shift.id },
      });

      let entry;
      let action: string;

      if (existingEntry) {
        entry = await tx.timeEntry.update({
          where: { id: existingEntry.id },
          data: {
            clockInTime: existingEntry.clockInTime || validated.actualStartTime,
            rawClockOutTime: existingEntry.rawClockOutTime || validated.actualEndTime,
            roundedClockOutTime: existingEntry.roundedClockOutTime || roundedClockOut,
            correctedClockInTime: validated.actualStartTime,
            correctedClockOutTime: roundedClockOut,
            qualification,
            discrepancyReason: validated.reason.trim(),
            arbitrationReason: `Régularisation oubli de pointage : ${validated.reason.trim()}`,
            managerId: manager.id,
            arbitratedAt: timestamp,
          },
        });
        action = "MISSED_CLOCK_IN_UPDATED";
      } else {
        entry = await tx.timeEntry.create({
          data: {
            shiftId: shift.id,
            userId: shift.userId,
            clockInTime: validated.actualStartTime,
            rawClockOutTime: validated.actualEndTime,
            roundedClockOutTime: roundedClockOut,
            correctedClockInTime: validated.actualStartTime,
            correctedClockOutTime: roundedClockOut,
            qualification,
            discrepancyReason: validated.reason.trim(),
            arbitrationReason: `Régularisation oubli de pointage : ${validated.reason.trim()}`,
            managerId: manager.id,
            arbitratedAt: timestamp,
          },
        });
        action = "MISSED_CLOCK_IN_RECORDED";
      }

      await tx.auditLog.create({
        data: {
          action,
          tableName: "TimeEntry",
          recordId: entry.id,
          userId: manager.id,
          payloadOld: existingEntry as unknown as Prisma.InputJsonValue,
          payloadNew: entry as unknown as Prisma.InputJsonValue,
          timestamp,
        },
      });

      return entry;
    });

    return { success: true, data: result };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

/**
 * Rectification managériale / Pouvoir d'arbitrage (prud'homal safe).
 * Règles impératives :
 *  - Ne jamais écraser la donnée brute initiale (clockInTime, rawClockOutTime restent intactes).
 *  - Enregistrer : correctedClockInTime, correctedClockOutTime, qualification, managerId, arbitrationReason, arbitratedAt.
 *  - Sauvegarder payloadOld et payloadNew dans AuditLog.
 * RBAC : MANAGER ou SUPER_ADMIN.
 */
export async function arbitrateTimeEntry(
  input: Omit<ArbitrateTimeEntryInput, "managerId"> & { managerId?: string }
): Promise<ActionResult> {
  try {
    refreshViews();
    const manager = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    const validated = ArbitrateTimeEntrySchema.parse({
      ...input,
      managerId: manager.id,
    });

    const currentEntry = await prisma.timeEntry.findUnique({
      where: { id: validated.timeEntryId },
    });

    if (!currentEntry) {
      return { success: false, error: "Pointage introuvable", code: "NOT_FOUND" };
    }

    const arbitrationTimestamp = new Date();

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.timeEntry.update({
        where: { id: validated.timeEntryId },
        data: {
          correctedClockInTime: validated.correctedClockInTime,
          correctedClockOutTime: validated.correctedClockOutTime,
          qualification: validated.qualification,
          arbitrationReason: validated.arbitrationReason,
          managerId: manager.id,
          arbitratedAt: arbitrationTimestamp,
        },
      });

      await tx.auditLog.create({
        data: {
          action: "TIME_ENTRY_ARBITRATED",
          tableName: "TimeEntry",
          recordId: updated.id,
          userId: manager.id,
          payloadOld: currentEntry as unknown as Prisma.InputJsonValue,
          payloadNew: updated as unknown as Prisma.InputJsonValue,
          timestamp: arbitrationTimestamp,
        },
      });

      return updated;
    });

    return { success: true, data: result };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}
