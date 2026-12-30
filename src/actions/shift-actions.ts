"use server";

import { prisma } from "@/lib/prisma";
import { refreshViews } from "@/lib/refresh-views";
import { requireUserWithRoles, getCurrentUser } from "@/lib/auth";
import {
  ShiftSchema,
  AcknowledgePlanningSchema,
  DerogationAgreementSchema,
  DerogationRefusalSchema,
  IdSchema,
  DateRangeSchema,
  ActionDateSchema,
  UpdateShiftInputSchema,
  type ShiftInput,
} from "@/schemas/validations";
import {
  validateProjectedShiftDailyRest,
  validateWeeklyHours,
  validateWeeklyRestDays,
  validateMaxConsecutiveWorkedDays,
  checkNoticePeriod,
  HCR_RULES,
} from "@/lib/hcr-rules";
import { Prisma, type Shift } from "@prisma/client";
import { addDays, format } from "date-fns";
import { shiftDatesForDay, toAppTime } from "@/lib/time-utils";
import { conflictingLeaves, removeLeaveDays, shiftLeaveDays } from "@/lib/leave-utils";

function dailyViolation(reason?: "overlap" | "amplitude" | "rest") {
  if (reason === "overlap") return { error: "Le créneau chevauche un shift déjà existant du salarié.", code: "SHIFT_OVERLAP" };
  if (reason === "amplitude") return { error: "Dépassement de l'amplitude journalière maximale de 13h.", code: "DAILY_AMPLITUDE_VIOLATION" };
  return { error: "Non-respect du repos quotidien légal (11h consécutives obligatoires).", code: "DAILY_REST_VIOLATION" };
}

async function noticeDelayDays(tx: Prisma.TransactionClient): Promise<number> {
  const settings = await tx.companySettings.findUnique({ where: { id: "default" } });
  return settings?.noticeDelayDays ?? HCR_RULES.DEFAULT_NOTICE_PERIOD_DAYS;
}

export type ActionResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string; code?: string; fieldErrors?: Record<string, string[]> };

/**
 * Création d'un shift par un manager / super admin.
 * Contrôles stricts :
 *  - RBAC (MANAGER ou SUPER_ADMIN)
 *  - Validation Zod
 *  - Contrôles légaux HCR (11h repos quotidien, 48h hebdo, 2 jours repos hebdo, max 5 jours consécutifs)
 *  - Délai de prévenance (< 8 jours déclenche statut EN_ATTENTE_DEROGATION et isLateModification: true)
 *  - Transaction atomique Prisma avec création d'AuditLog.
 */
export async function createShift(input: ShiftInput): Promise<ActionResult<Shift>> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    const validated = ShiftSchema.parse(input);

    // Récupération des shifts existants du salarié pour contrôler la conformité HCR
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${validated.userId} FOR UPDATE`;
      if ((await conflictingLeaves(tx, validated.userId, validated.startTime, validated.endTime)).length) {
        return { success: false, error: "Un congé validé couvre ce créneau.", code: "LEAVE_CONFLICT" };
      }
      const existingShifts = await tx.shift.findMany({
        where: {
          userId: validated.userId,
          status: { not: "ANNULE" },
        },
        select: {
          id: true,
          startTime: true,
          endTime: true,
        },
      });

      // 1. Contrôle du repos quotidien (11h)
      const combinedShifts = [
        ...existingShifts,
        { startTime: validated.startTime, endTime: validated.endTime },
      ];

      const dailyRestCheck = validateProjectedShiftDailyRest(existingShifts, validated);
      if (!dailyRestCheck.isValid) {
        return {
          success: false,
          ...dailyViolation(dailyRestCheck.reason),
        };
      }

      // 2. Contrôle du plafond hebdomadaire (48h max)
      const weeklyHoursCheck = validateWeeklyHours(
        existingShifts,
        { startTime: validated.startTime, endTime: validated.endTime }
      );
      if (!weeklyHoursCheck.isValid) {
        return {
          success: false,
          error: `Dépassement du plafond hebdomadaire légal de 48h (cumul projeté : ${weeklyHoursCheck.totalHours}h).`,
          code: "WEEKLY_HOURS_EXCEEDED",
        };
      }

      // 3. Contrôle du repos hebdomadaire (2 jours de repos / max 5 jours consécutifs)
      const weeklyRestCheck = validateWeeklyRestDays(
        combinedShifts,
        validated.startTime
      );
      if (!weeklyRestCheck.isValid || !validateWeeklyRestDays(combinedShifts, validated.endTime).isValid) {
        return {
          success: false,
          error: "Non-respect du repos hebdomadaire obligatoire (minimum 2 jours de repos par semaine civile).",
          code: "WEEKLY_REST_VIOLATION",
        };
      }

      const consecutiveDaysCheck = validateMaxConsecutiveWorkedDays(combinedShifts);
      if (!consecutiveDaysCheck.isValid) {
        return {
          success: false,
          error: `Interdiction de planifier plus de 5 jours consécutifs travaillés (${consecutiveDaysCheck.maxConsecutiveFound} jours trouvés).`,
          code: "CONSECUTIVE_DAYS_VIOLATION",
        };
      }

      // 4. Délai de prévenance (8 jours calendaires)
      const noticeCheck = checkNoticePeriod(validated.startTime, new Date());
      const isLate = noticeCheck.requiresDerogation;
      const finalStatus = isLate ? "EN_ATTENTE_DEROGATION" : validated.status;

      // Transaction atomique création Shift + AuditLog
      const shift = await tx.shift.create({
        data: {
          userId: validated.userId,
          slotId: validated.slotId ?? null,
          startTime: validated.startTime,
          endTime: validated.endTime,
          status: finalStatus,
          isLateModification: isLate,
          derogationRequestedAt: isLate ? new Date() : null,
          planningVersion: validated.planningVersion ?? 1,
        },
      });

      await tx.auditLog.create({
        data: {
          action: "SHIFT_CREATED",
          tableName: "Shift",
          recordId: shift.id,
          userId: actor.id,
          payloadOld: Prisma.JsonNull,
          payloadNew: JSON.parse(JSON.stringify(shift)) as Prisma.InputJsonValue,
          timestamp: new Date(),
        },
      });

      return { success: true, data: shift };
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

/**
 * Instanciation de la quinzaine à partir de la grille type (MasterTemplate).
 * RBAC : MANAGER ou SUPER_ADMIN.
 * Pour chaque modèle de template actif, crée les shifts correspondants
 * pour les salariés éligibles sur la période de 14 jours débutant à startDate.
 */
export async function applyMasterTemplate(startDate: Date): Promise<ActionResult> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);

    startDate = ActionDateSchema.parse(startDate);
    // Récupérer les templates actifs
    const templates = await prisma.masterTemplate.findMany({
      where: { isActive: true },
      orderBy: [{ weekNumber: "asc" }, { dayOfWeek: "asc" }],
    });

    if (templates.length === 0) {
      return {
        success: false,
        error: "Aucun planning type actif configuré.",
        code: "NO_ACTIVE_TEMPLATES",
      };
    }

    // Récupérer les utilisateurs salariés ciblés
    const employees = await prisma.user.findMany({
      where: { role: "SALARIE" },
      select: { id: true, role: true },
    });

    if (employees.length === 0) {
      return {
        success: false,
        error: "Aucun salarié disponible pour appliquer le planning type.",
        code: "NO_EMPLOYEES_FOUND",
      };
    }

    const createdShifts: ShiftInput[] = [];
    const baseDate = toAppTime(new Date(startDate));

    for (const template of templates) {
      // Calcul du jour cible (semaine 1 = offset 0 à 6 jours, semaine 2 = offset 7 à 13 jours)
      const weekOffset = (template.weekNumber - 1) * 7;
      // dayOfWeek : 1 (Lundi) -> 7 (Dimanche) => offset = dayOfWeek - 1
      const dayOffset = weekOffset + (template.dayOfWeek - 1);

      const { startTime: shiftStart, endTime: shiftEnd } = shiftDatesForDay(
        format(addDays(baseDate, dayOffset), "yyyy-MM-dd"), template.startTime, template.endTime
      );

      // Associer au premier salarié disponible ou filtré selon roleTarget
      const eligibleEmployee = employees.find((e) => e.role === template.roleTarget) ?? employees[0];

      createdShifts.push(ShiftSchema.parse({
        userId: eligibleEmployee.id,
        startTime: shiftStart,
        endTime: shiftEnd,
        status: "BROUILLON",
        isLateModification: false,
        planningVersion: 1,
      }));
    }

    const created = await prisma.$transaction(async (tx) => {
      for (const userId of [...new Set(createdShifts.map((item) => item.userId))].sort()) {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      }
      const results = [];
      for (const item of createdShifts) {
        if ((await conflictingLeaves(tx, item.userId, item.startTime, item.endTime)).length) {
          throw new Error("Un congé validé couvre un créneau du planning type.");
        }
        const existing = await tx.shift.findMany({
          where: { userId: item.userId, status: { not: "ANNULE" } },
          select: { id: true, startTime: true, endTime: true },
        });
        const combined = [...existing, item];
        const rest = validateProjectedShiftDailyRest(existing, item);
        if (!rest.isValid) throw new Error(dailyViolation(rest.reason).error);
        if (!validateWeeklyHours(existing, item).isValid) throw new Error("Dépassement du plafond hebdomadaire légal de 48h.");
        if (!validateWeeklyRestDays(combined, item.startTime).isValid ||
            !validateWeeklyRestDays(combined, item.endTime).isValid ||
            !validateMaxConsecutiveWorkedDays(combined).isValid) {
          throw new Error("Non-respect du repos hebdomadaire obligatoire.");
        }
        const isLate = checkNoticePeriod(item.startTime).requiresDerogation;
        const shift = await tx.shift.create({
          data: {
            userId: item.userId,
            startTime: item.startTime,
            endTime: item.endTime,
            status: isLate ? "EN_ATTENTE_DEROGATION" : "BROUILLON",
            isLateModification: isLate,
            derogationRequestedAt: isLate ? new Date() : null,
            planningVersion: 1,
          },
        });
        results.push(shift);
        await tx.auditLog.create({
          data: {
            action: "SHIFT_CREATED",
            tableName: "Shift",
            recordId: shift.id,
            userId: actor.id,
            payloadOld: Prisma.JsonNull,
            payloadNew: JSON.parse(JSON.stringify(shift)) as Prisma.InputJsonValue,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          action: "MASTER_TEMPLATE_APPLIED",
          tableName: "Shift",
          recordId: "BATCH",
          userId: actor.id,
          payloadNew: { count: results.length, startDate: baseDate.toISOString() } as unknown as Prisma.InputJsonValue,
          timestamp: new Date(),
        },
      });

      return results;
    });

    return { success: true, data: created };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

/**
 * Publication de la quinzaine.
 * Fait basculer les shifts de la période de 'BROUILLON' vers 'PUBLIE'
 * (ou 'EN_ATTENTE_DEROGATION' si le shift est prévu dans moins de 8 jours, J < 8).
 * RBAC : MANAGER ou SUPER_ADMIN.
 */
export async function publishQuinzaine(
  startDate: Date,
  endDate: Date
): Promise<ActionResult> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);

    if (!DateRangeSchema.safeParse({ startDate, endDate }).success) {
      return { success: false, error: "Période de publication invalide." };
    }

    const now = new Date();
    const result = await prisma.$transaction(async (tx) => {
      const candidates = await tx.shift.findMany({
        where: { startTime: { gte: startDate, lte: endDate }, status: "BROUILLON" },
        orderBy: { id: "asc" },
        select: { id: true },
      });
      const noticeDays = await noticeDelayDays(tx);
      let publishedCount = 0;
      let derogationCount = 0;

      for (const candidate of candidates) {
        await tx.$queryRaw`SELECT id FROM "Shift" WHERE id = ${candidate.id} FOR UPDATE`;
        const shift = await tx.shift.findUnique({ where: { id: candidate.id } });
        if (!shift || shift.status !== "BROUILLON" || shift.startTime < startDate || shift.startTime > endDate) continue;
        const noticeCheck = checkNoticePeriod(shift.startTime, now, noticeDays);
        const requiresDerogation = noticeCheck.requiresDerogation;
        const newStatus = requiresDerogation ? "EN_ATTENTE_DEROGATION" : "PUBLIE";

        if (requiresDerogation) derogationCount++;
        else publishedCount++;

        const updated = await tx.shift.update({
          where: { id: shift.id },
          data: {
            status: newStatus,
            isLateModification: requiresDerogation,
            derogationRequestedAt: requiresDerogation ? now : null,
            planningVersion: (shift.planningVersion || 1) + 1,
          },
        });
        await tx.auditLog.create({
          data: {
            action: "SHIFT_PUBLISHED",
            tableName: "Shift",
            recordId: shift.id,
            userId: actor.id,
            payloadOld: JSON.parse(JSON.stringify(shift)) as Prisma.InputJsonValue,
            payloadNew: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue,
            timestamp: now,
          },
        });
      }

      if (publishedCount + derogationCount > 0) await tx.auditLog.create({
        data: {
          action: "QUINZAINE_PUBLISHED",
          tableName: "Shift",
          recordId: "BATCH",
          userId: actor.id,
          payloadNew: {
            total: publishedCount + derogationCount,
            publishedCount,
            derogationCount,
            startDate: startDate.toISOString(),
            endDate: endDate.toISOString(),
          } as unknown as Prisma.InputJsonValue,
          timestamp: now,
        },
      });

      return { publishedCount, derogationCount };
    });

    return { success: true, data: result };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

/**
 * Modification d'un shift par un manager / super admin.
 * Contrôles stricts :
 *  - RBAC (MANAGER ou SUPER_ADMIN)
 *  - Sauvegarde de l'ancien état
 *  - Contrôles HCR recalculés
 *  - Recalcul du délai de prévenance (J < 8 => EN_ATTENTE_DEROGATION)
 *  - Transaction atomique avec AuditLog (payloadOld et payloadNew).
 */
export async function updateShift(
  shiftId: string,
  input: Partial<ShiftInput>
): Promise<ActionResult> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    shiftId = IdSchema.parse(shiftId);
    input = UpdateShiftInputSchema.parse(input);

    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Shift" WHERE id = ${shiftId} FOR UPDATE`;
      const currentShift = await tx.shift.findUnique({
        where: { id: shiftId },
      });

      if (!currentShift) {
        return { success: false, error: "Shift introuvable", code: "NOT_FOUND" };
      }
      if (currentShift.leaveAction) {
        return { success: false, error: "Une décision liée à un congé attend l'accord du salarié." };
      }
      const nextStart = input.startTime ?? currentShift.startTime;
      const nextEnd = input.endTime ?? currentShift.endTime;
      if (
        nextStart.getTime() === currentShift.startTime.getTime() &&
        nextEnd.getTime() === currentShift.endTime.getTime() &&
        (input.userId ?? currentShift.userId) === currentShift.userId &&
        (input.slotId ?? currentShift.slotId) === currentShift.slotId
      ) {
        // Rien n'a changé : la signature et la version du planning restent valables.
        return { success: true, data: currentShift };
      }

      const updatedData = {
        userId: input.userId ?? currentShift.userId,
        slotId: input.slotId ?? currentShift.slotId,
        startTime: input.startTime ?? currentShift.startTime,
        endTime: input.endTime ?? currentShift.endTime,
        planningVersion: (currentShift.planningVersion || 1) + 1,
      };

      const validated = ShiftSchema.parse(updatedData);
      for (const userId of [...new Set([currentShift.userId, validated.userId])].sort()) {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      }
      if ((await conflictingLeaves(tx, validated.userId, validated.startTime, validated.endTime)).length) {
        return { success: false, error: "Un congé validé couvre ce créneau.", code: "LEAVE_CONFLICT" };
      }

      // Shifts existants hors celui modifié
      const otherShifts = await tx.shift.findMany({
        where: {
          userId: validated.userId,
          id: { not: shiftId },
          status: { not: "ANNULE" },
        },
        select: { id: true, startTime: true, endTime: true },
      });

      const combinedShifts = [
        ...otherShifts,
        { startTime: validated.startTime, endTime: validated.endTime },
      ];

      const dailyRestCheck = validateProjectedShiftDailyRest(otherShifts, validated);
      if (!dailyRestCheck.isValid) {
        return {
          success: false,
          ...dailyViolation(dailyRestCheck.reason),
        };
      }

      const weeklyHoursCheck = validateWeeklyHours(otherShifts, {
        startTime: validated.startTime,
        endTime: validated.endTime,
      });
      if (!weeklyHoursCheck.isValid) {
        return {
          success: false,
          error: `Dépassement du plafond hebdomadaire légal de 48h (${weeklyHoursCheck.totalHours}h).`,
          code: "WEEKLY_HOURS_EXCEEDED",
        };
      }

      const weeklyRestCheck = validateWeeklyRestDays(
        combinedShifts,
        validated.startTime
      );
      if (!weeklyRestCheck.isValid || !validateWeeklyRestDays(combinedShifts, validated.endTime).isValid) {
        return {
          success: false,
          error: "Non-respect du repos hebdomadaire obligatoire.",
          code: "WEEKLY_REST_VIOLATION",
        };
      }

      const consecutiveDaysCheck = validateMaxConsecutiveWorkedDays(combinedShifts);
      if (!consecutiveDaysCheck.isValid) {
        return {
          success: false,
          error: "Plus de 5 jours consécutifs travaillés.",
          code: "CONSECUTIVE_DAYS_VIOLATION",
        };
      }

      // Délai de prévenance recalculé à la modification. Un brouillon reste un brouillon :
      // le salarié n'en est informé, et son accord n'est demandé, qu'à la publication.
      const noticeCheck = checkNoticePeriod(validated.startTime, new Date(), await noticeDelayDays(tx));
      const isLate = noticeCheck.requiresDerogation && currentShift.status !== "BROUILLON";
      const finalStatus = isLate ? "EN_ATTENTE_DEROGATION" : currentShift.status;

      const updated = await tx.shift.update({
        where: { id: shiftId },
        data: {
          startTime: validated.startTime,
          endTime: validated.endTime,
          userId: validated.userId,
          slotId: validated.slotId ?? null,
          status: finalStatus,
          isLateModification: isLate,
          derogationRequestedAt: isLate ? new Date() : null,
          derogationAcceptedAt: isLate ? null : currentShift.derogationAcceptedAt,
          // La signature portait sur l'ancien horaire : le salarié doit signer la nouvelle version.
          acknowledgedAt: null,
          planningVersion: updatedData.planningVersion,
        },
      });

      await tx.auditLog.create({
        data: {
          action: "SHIFT_UPDATED",
          tableName: "Shift",
          recordId: shiftId,
          userId: actor.id,
          payloadOld: currentShift as unknown as Prisma.InputJsonValue,
          payloadNew: updated as unknown as Prisma.InputJsonValue,
          timestamp: new Date(),
        },
      });

      return { success: true, data: updated };
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

export async function deleteShift(shiftId: string): Promise<ActionResult> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    shiftId = IdSchema.parse(shiftId);
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Shift" WHERE id = ${shiftId} FOR UPDATE`;
      const shift = await tx.shift.findUnique({
        where: { id: shiftId },
        include: { _count: { select: { timeEntries: true, shiftSwaps: true, replacementRequests: true } } },
      });
      if (!shift) return { success: false, error: "Shift introuvable", code: "NOT_FOUND" };
      if (shift.leaveAction && shift.status !== "BROUILLON") return { success: false, error: "Une décision liée à un congé attend l'accord du salarié." };
      if (shift._count.timeEntries > 0) {
        return { success: false, error: "Impossible de supprimer un shift associé à un pointage.", code: "HAS_TIME_ENTRIES" };
      }
      if (shift._count.shiftSwaps > 0) {
        return { success: false, error: "Impossible de supprimer un shift associé à une demande d'échange.", code: "HAS_SWAPS" };
      }
      if (shift._count.replacementRequests > 0) {
        return { success: false, error: "Impossible de supprimer un shift associé à une demande de remplacement.", code: "HAS_REPLACEMENT_REQUESTS" };
      }
      const oldShift = await tx.shift.findUniqueOrThrow({ where: { id: shiftId } });
      await tx.shift.delete({ where: { id: shiftId } });
      await tx.auditLog.create({
        data: {
          action: "SHIFT_DELETED",
          tableName: "Shift",
          recordId: shiftId,
          userId: actor.id,
          payloadOld: JSON.parse(JSON.stringify(oldShift)) as Prisma.InputJsonValue,
          payloadNew: Prisma.JsonNull,
        },
      });
      return { success: true, data: { id: shiftId } };
    });
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "Erreur inconnue" };
  }
}

/**
 * Émargement du planning publié : une seule signature pour tous les services affichés.
 * Chaque service est signé dans la version exacte que le salarié a sous les yeux ; si l'un d'eux a
 * changé entre-temps, rien n'est signé. Seul le titulaire peut signer.
 */
export async function acknowledgePlanning(input: {
  shifts: { id: string; planningVersion: number }[];
}): Promise<ActionResult<{ signedCount: number }>> {
  try {
    refreshViews();
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "UNAUTHORIZED", code: "UNAUTHORIZED" };
    }
    const requested = new Map(AcknowledgePlanningSchema.parse(input).shifts.map((shift) => [shift.id, shift.planningVersion]));
    const signedAt = new Date();

    return await prisma.$transaction(async (tx) => {
      const ids = [...requested.keys()].sort();
      await tx.$queryRaw`SELECT id FROM "Shift" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
      const shifts = await tx.shift.findMany({ where: { id: { in: ids }, userId: user.id } });
      if (shifts.length !== ids.length || shifts.some((shift) =>
        shift.status !== "PUBLIE" || shift.planningVersion !== requested.get(shift.id))) {
        return {
          success: false,
          error: "Le planning a changé. Relisez-le avant de signer.",
          code: "PLANNING_CHANGED",
        };
      }

      const unsigned = shifts.filter((shift) => !shift.acknowledgedAt);
      await tx.shift.updateMany({
        where: { id: { in: unsigned.map((shift) => shift.id) } },
        data: { acknowledgedAt: signedAt },
      });
      await tx.auditLog.createMany({
        data: unsigned.map((shift) => ({
          action: "SHIFT_ACKNOWLEDGED",
          tableName: "Shift",
          recordId: shift.id,
          userId: user.id,
          payloadOld: { acknowledgedAt: null, planningVersion: shift.planningVersion },
          payloadNew: {
            acknowledgedAt: signedAt.toISOString(),
            acknowledgedVersion: shift.planningVersion,
            startTime: shift.startTime.toISOString(),
            endTime: shift.endTime.toISOString(),
            signedBy: user.id,
          },
          timestamp: signedAt,
        })),
      });
      return { success: true, data: { signedCount: unsigned.length } };
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

/**
 * Acceptation expresse par l'équipier d'une modification tardive (J < 8).
 * RBAC : SALARIE titulaire du créneau.
 */
export async function acceptDerogation(input: {
  shiftId: string;
  comment?: string;
  planningVersion?: number;
}): Promise<ActionResult> {
  try {
    refreshViews();
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "UNAUTHORIZED", code: "UNAUTHORIZED" };
    }

    const validated = DerogationAgreementSchema.parse(input);

    const acceptanceTime = new Date();

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Shift" WHERE id = ${validated.shiftId} FOR UPDATE`;
      const shift = await tx.shift.findUnique({ where: { id: validated.shiftId } });
      if (!shift || shift.userId !== user.id) throw new Error("Créneau introuvable ou accès refusé.");
      if (shift.status !== "EN_ATTENTE_DEROGATION") throw new Error("Cette dérogation n'est plus en attente.");
      if (validated.planningVersion !== shift.planningVersion) throw new Error("Le planning a changé. Actualisez la page avant de confirmer.");
      if (shift.leaveAction === "OVERRIDE") {
        const leaves = await conflictingLeaves(tx, shift.userId, shift.startTime, shift.endTime);
        if (!leaves.some((leave) => leave.id === shift.leaveRequestId)) throw new Error("Le congé concerné a changé. Actualisez la page.");
        const { first, last } = shiftLeaveDays(shift.startTime, shift.endTime);
        for (const leave of leaves) await removeLeaveDays(tx, leave, first, last, user.id, shift.id);
      }
      const updated = await tx.shift.update({
        where: { id: shift.id },
        data: {
          status: shift.leaveAction === "RELEASE" ? "ANNULE" : "PUBLIE",
          derogationAcceptedAt: acceptanceTime,
          // L'accord exprès vaut prise de connaissance de ce service dans cette version.
          acknowledgedAt: acceptanceTime,
          derogationComment: validated.comment ?? null,
          leaveAction: null,
        },
      });

      await tx.auditLog.create({
        data: {
          action: "DEROGATION_ACCEPTED",
          tableName: "Shift",
          recordId: shift.id,
          userId: user.id,
          payloadOld: JSON.parse(JSON.stringify(shift)) as Prisma.InputJsonValue,
          payloadNew: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue,
          timestamp: acceptanceTime,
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

/**
 * Refus par l'équipier d'une modification tardive (J < 8).
 *  - S'il avait déjà un horaire publié pour ce service, cet horaire est rétabli.
 *  - Sinon (ajout tardif), le service lui est retiré et redevient à pourvoir.
 * Le refus est tracé et signalé au manager.
 */
export async function refuseDerogation(input: {
  shiftId: string;
  planningVersion: number;
  comment?: string;
}): Promise<ActionResult<{ restored: boolean }>> {
  try {
    refreshViews();
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "UNAUTHORIZED", code: "UNAUTHORIZED" };
    }
    const validated = DerogationRefusalSchema.parse(input);
    const now = new Date();

    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Shift" WHERE id = ${validated.shiftId} FOR UPDATE`;
      const shift = await tx.shift.findUnique({ where: { id: validated.shiftId } });
      if (!shift || shift.userId !== user.id) throw new Error("Créneau introuvable ou accès refusé.");
      if (shift.status !== "EN_ATTENTE_DEROGATION") throw new Error("Cette dérogation n'est plus en attente.");
      if (shift.planningVersion !== validated.planningVersion) {
        throw new Error("Le planning a changé. Actualisez la page avant de répondre.");
      }

      let previous: { startTime: Date; endTime: Date; acknowledgedAt: Date | null } | null = null;
      if (shift.leaveAction === "RELEASE") {
        previous = { startTime: shift.startTime, endTime: shift.endTime, acknowledgedAt: shift.acknowledgedAt };
      } else if (!shift.leaveAction) {
        previous = await lastPublishedSchedule(tx, shift);
      }
      if (previous) {
        const overlap = await tx.shift.findFirst({
          where: {
            userId: user.id, id: { not: shift.id }, status: { not: "ANNULE" },
            startTime: { lt: previous.endTime }, endTime: { gt: previous.startTime },
          },
        });
        if (overlap) {
          throw new Error("Votre ancien horaire chevauche un autre de vos services. Voyez directement avec votre manager.");
        }
      }

      const updated = await tx.shift.update({
        where: { id: shift.id },
        data: {
          ...(previous ? { ...previous, status: "PUBLIE" as const } : { status: "ANNULE" as const }),
          isLateModification: false,
          derogationRequestedAt: null,
          derogationComment: validated.comment || null,
          leaveAction: null,
          planningVersion: shift.planningVersion + 1,
        },
      });
      await tx.auditLog.create({
        data: {
          action: "DEROGATION_REFUSED",
          tableName: "Shift",
          recordId: shift.id,
          userId: user.id,
          payloadOld: JSON.parse(JSON.stringify(shift)) as Prisma.InputJsonValue,
          payloadNew: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue,
          timestamp: now,
        },
      });
      return { success: true, data: { restored: Boolean(previous) } };
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Erreur inconnue";
    return { success: false, error: message };
  }
}

/**
 * Dernier horaire publié de ce service pour ce salarié, relu dans le registre d'audit :
 * on remonte les modifications restées en attente jusqu'à l'état publié qui les précédait.
 */
async function lastPublishedSchedule(tx: Prisma.TransactionClient, shift: Shift) {
  const history = await tx.auditLog.findMany({
    where: { tableName: "Shift", recordId: shift.id, action: { in: ["SHIFT_UPDATED", "SHIFT_PUBLISHED"] } },
    orderBy: { timestamp: "desc" },
    select: { payloadOld: true },
  });
  for (const { payloadOld } of history) {
    const old = payloadOld as { status?: string; userId?: string; startTime?: string; endTime?: string; acknowledgedAt?: string | null } | null;
    if (old?.status === "EN_ATTENTE_DEROGATION" && old.userId === shift.userId) continue;
    if (old?.status !== "PUBLIE" || old.userId !== shift.userId || !old.startTime || !old.endTime) return null;
    return {
      startTime: new Date(old.startTime),
      endTime: new Date(old.endTime),
      acknowledgedAt: old.acknowledgedAt ? new Date(old.acknowledgedAt) : null,
    };
  }
  return null;
}
