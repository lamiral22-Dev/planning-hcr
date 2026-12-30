"use server";

import { prisma } from "@/lib/prisma";
import { refreshViews } from "@/lib/refresh-views";
import { requireUserWithRoles, getCurrentUser } from "@/lib/auth";
import {
  RestaurantSlotSchema, AssignRestaurantSlotSchema, RestaurantClosureSchema,
  ReplacementResponseSchema, DuplicateRestaurantWeekSchema, IdSchema,
} from "@/schemas/validations";
import { appDayKey, formatAppTime, fromAppTime, shiftDatesForDay, toAppTime } from "@/lib/time-utils";
import {
  checkNoticePeriod,
  shiftsAround,
  validateProjectedShiftDailyRest,
  validateMaxConsecutiveWorkedDays,
  validateWeeklyHours,
  validateWeeklyRestDays,
} from "@/lib/hcr-rules";
import { addDays, differenceInCalendarDays, format, startOfWeek } from "date-fns";
import { Prisma, type RestaurantSlot, type Shift, type ShiftReplacementRequest } from "@prisma/client";
import { conflictingLeaves, leaveDate, leaveKey, overlapsLeave, removeLeaveDays, shiftLeaveDays } from "@/lib/leave-utils";

export type RestaurantActionResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string; code?: string };

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export async function saveRestaurantSlot(input: unknown): Promise<RestaurantActionResult<RestaurantSlot>> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    const slot = RestaurantSlotSchema.parse(input);
    const result = await prisma.$transaction(async (tx) => {
      const current = slot.id
        ? await tx.restaurantSlot.findUnique({ where: { id: slot.id } })
        : null;
      if (slot.id && !current) throw new Error("Créneau introuvable.");
      const updated = current
        ? await tx.restaurantSlot.update({
            where: { id: current.id },
            data: { name: slot.name, startTime: slot.startTime, endTime: slot.endTime, closedDays: slot.closedDays, isActive: slot.isActive, requiredCount: slot.requiredCount },
          })
        : await tx.restaurantSlot.create({
            data: { name: slot.name, startTime: slot.startTime, endTime: slot.endTime, closedDays: slot.closedDays, isActive: slot.isActive, requiredCount: slot.requiredCount },
          });
      await tx.auditLog.create({
        data: {
          action: current ? "RESTAURANT_SLOT_UPDATED" : "RESTAURANT_SLOT_CREATED",
          tableName: "RestaurantSlot",
          recordId: updated.id,
          userId: actor.id,
          payloadOld: current ? json(current) : Prisma.JsonNull,
          payloadNew: json(updated),
        },
      });
      return updated;
    });
    return { success: true, data: result };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Erreur inattendue." };
  }
}

export async function toggleRestaurantClosure(
  slotId: string,
  date: string,
): Promise<RestaurantActionResult<{ closed: boolean }>> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    ({ slotId, date } = RestaurantClosureSchema.parse({ slotId, date }));
    const parsedDate = new Date(`${date}T12:00:00`);
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`restaurant-slot:${slotId}`}, 0))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${slotId}:${date}`}, 0))`;
      await tx.$queryRaw`SELECT id FROM "RestaurantSlot" WHERE id = ${slotId} FOR UPDATE`;
      const closureDate = new Date(Date.UTC(parsedDate.getFullYear(), parsedDate.getMonth(), parsedDate.getDate()));
      const slot = await tx.restaurantSlot.findUnique({ where: { id: slotId } });
      if (!slot) return { success: false as const, error: "Créneau introuvable." };
      const current = await tx.restaurantClosure.findUnique({
        where: { slotId_date: { slotId, date: closureDate } },
      });
      const dayNumber = ((parsedDate.getDay() + 6) % 7) + 1;
      const closed = current ? !current.isClosed : !slot.closedDays.includes(dayNumber);
      const changed = current
        ? await tx.restaurantClosure.update({ where: { id: current.id }, data: { isClosed: closed } })
        : await tx.restaurantClosure.create({ data: { slotId, date: closureDate, isClosed: closed } });
      await tx.auditLog.create({
        data: {
          action: closed ? "RESTAURANT_SLOT_CLOSED" : "RESTAURANT_SLOT_REOPENED",
          tableName: "RestaurantClosure",
          recordId: current?.id ?? changed.id,
          userId: actor.id,
          payloadOld: current ? json(current) : Prisma.JsonNull,
          payloadNew: json(changed),
        },
      });
      return { success: true as const, data: { closed } };
    });
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Erreur inattendue." };
  }
}

function validateAssignment(existing: { startTime: Date; endTime: Date }[], next: { startTime: Date; endTime: Date }) {
  const combined = [...existing, next];
  const dailyRest = validateProjectedShiftDailyRest(existing, next);
  if (!dailyRest.isValid) {
    return { error: dailyRest.reason === "overlap"
      ? "Le créneau chevauche un autre shift du salarié."
      : dailyRest.reason === "amplitude"
        ? "L'amplitude journalière dépasse 13 heures."
        : "Le repos quotidien de 11 heures n'est pas respecté." };
  }
  if (!validateWeeklyHours(existing, next).isValid) return { error: "Le plafond de 48 heures hebdomadaires serait dépassé." };
  if (!validateWeeklyRestDays(combined, next.startTime).isValid ||
      !validateWeeklyRestDays(combined, next.endTime).isValid ||
      !validateMaxConsecutiveWorkedDays(combined).isValid) {
    return { error: "Le repos hebdomadaire obligatoire ne serait pas respecté." };
  }
  return null;
}

export async function assignRestaurantSlot(
  input: unknown,
): Promise<RestaurantActionResult<Shift | { requestId: string; pending: true }>> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    const { slotId, userId, date, forceOverrideLeave, replaceShiftId } = AssignRestaurantSlotSchema.parse(input);
    const startOfDay = shiftDatesForDay(date, "00:00", "23:59").startTime;
    const nextDay = shiftDatesForDay(format(addDays(toAppTime(startOfDay), 1), "yyyy-MM-dd"), "00:00", "00:01").startTime;

    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`restaurant-slot:${slotId}`}, 0))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${slotId}:${date}`}, 0))`;
      await tx.$queryRaw`SELECT id FROM "RestaurantSlot" WHERE id = ${slotId} FOR UPDATE`;
      const slot = await tx.restaurantSlot.findUnique({ where: { id: slotId } });
      if (!slot?.isActive) return { success: false as const, error: "Ce créneau n'est plus actif." };
      const slotShift = shiftDatesForDay(date, slot.startTime, slot.endTime);
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const employee = await tx.user.findFirst({ where: { id: userId, role: { in: ["SALARIE", "MANAGER"] }, isActive: true } });
      if (!employee) return { success: false as const, error: "Salarié actif introuvable." };
      const leaves = await conflictingLeaves(tx, userId, slotShift.startTime, slotShift.endTime);
      if (leaves.length && !forceOverrideLeave) {
        return { success: false as const, error: "Ce salarié a un congé validé sur ce créneau.", code: "LEAVE_CONFLICT" };
      }
      if (leaves.length && await tx.shift.findFirst({
        where: { userId, leaveAction: "RELEASE", status: "EN_ATTENTE_DEROGATION",
          startTime: { lt: slotShift.endTime }, endTime: { gt: slotShift.startTime } },
      })) {
        return { success: false as const, error: "La libération d'un créneau attend encore l'accord du salarié." };
      }
      const closureDate = new Date(`${date}T12:00:00`);
      const closureKey = new Date(Date.UTC(closureDate.getFullYear(), closureDate.getMonth(), closureDate.getDate()));
      const closure = await tx.restaurantClosure.findUnique({
        where: { slotId_date: { slotId, date: closureKey } },
      });
      const dayNumber = ((closureDate.getDay() + 6) % 7) + 1;
      if (closure?.isClosed ?? slot.closedDays.includes(dayNumber)) {
        return { success: false as const, error: "Ce créneau est fermé à cette date." };
      }

      const occupants = await tx.shift.findMany({
        where: {
          slotId,
          startTime: { gte: startOfDay, lt: nextDay },
          status: { not: "ANNULE" },
        },
        orderBy: { id: "asc" },
      });
      const alreadyThere = occupants.find((shift) => shift.userId === userId);
      if (alreadyThere) return { success: true as const, data: alreadyThere };
      // Plusieurs personnes peuvent tenir le même poste : sans remplacement demandé, on ajoute.
      const occupied = replaceShiftId ? occupants.find((shift) => shift.id === replaceShiftId) : undefined;
      if (replaceShiftId && !occupied) {
        return { success: false as const, error: "Le service à remplacer a changé. Actualisez la page." };
      }
      if (occupied?.leaveAction) {
        return { success: false as const, error: "Ce créneau attend une décision du salarié concernant son congé." };
      }
      if (leaves.length && occupied) {
        return { success: false as const, error: "Cette personne a un congé validé : elle ne peut pas remplacer un collègue sur ce créneau." };
      }

      const settings = await tx.companySettings.findUnique({ where: { id: "default" } });
      const noticeDays = settings?.noticeDelayDays ?? 8;

      if (occupied) {
        // Un brouillon n'a pas été communiqué : il se réaffecte librement, sans accord du salarié.
        const notice = checkNoticePeriod(occupied.startTime, new Date(), noticeDays);
        if (notice.requiresDerogation && occupied.status !== "BROUILLON") {
          const pending = await tx.shiftReplacementRequest.findFirst({
            where: { shiftId: occupied.id, proposedUserId: userId, status: "EN_ATTENTE" },
          });
          if (pending) return { success: true as const, data: { requestId: pending.id, pending: true } };
          const request = await tx.shiftReplacementRequest.create({
            data: { shiftId: occupied.id, proposedUserId: userId, requestedById: actor.id },
          });
          await tx.auditLog.create({
            data: {
              action: "SHIFT_REPLACEMENT_REQUESTED",
              tableName: "ShiftReplacementRequest",
              recordId: request.id,
              userId: actor.id,
              payloadOld: Prisma.JsonNull,
              payloadNew: json({ ...request, originalUserId: occupied.userId, proposedUserId: userId }),
            },
          });
          return { success: true as const, data: { requestId: request.id, pending: true } };
        }

        const existing = await tx.shift.findMany({
          where: { userId, status: { not: "ANNULE" }, id: { not: occupied.id }, ...shiftsAround(slotShift) },
          select: { startTime: true, endTime: true },
        });
        const violation = validateAssignment(existing, slotShift);
        if (violation) return { success: false as const, error: violation.error };
        const updated = await tx.shift.update({
          where: { id: occupied.id },
          data: {
            userId,
            isLateModification: false,
            derogationRequestedAt: null,
            derogationAcceptedAt: null,
            acknowledgedAt: null,
            planningVersion: occupied.planningVersion + 1,
          },
        });
        await tx.auditLog.create({
          data: {
            action: "SHIFT_UPDATED",
            tableName: "Shift",
            recordId: occupied.id,
            userId: actor.id,
            payloadOld: json(occupied),
            payloadNew: json(updated),
          },
        });
        return { success: true as const, data: updated };
      }

      const existing = await tx.shift.findMany({
        where: { userId, status: { not: "ANNULE" }, ...shiftsAround(slotShift) },
        select: { startTime: true, endTime: true },
      });
      const violation = validateAssignment(existing, slotShift);
      if (violation) return { success: false as const, error: violation.error };
      // L'affectation est un brouillon, invisible du salarié jusqu'à la publication, qui demandera
      // son accord si le délai de prévenance n'est plus respecté.
      const late = checkNoticePeriod(slotShift.startTime, new Date(), noticeDays).requiresDerogation;
      const created = await tx.shift.create({
        data: {
          userId,
          slotId,
          startTime: slotShift.startTime,
          endTime: slotShift.endTime,
          status: "BROUILLON",
          leaveRequestId: late && leaves.length ? leaves[0].id : null,
          leaveAction: late && leaves.length ? "OVERRIDE" : null,
        },
      });
      if (!late && leaves.length) {
        const { first, last } = shiftLeaveDays(slotShift.startTime, slotShift.endTime);
        for (const leave of leaves) await removeLeaveDays(tx, leave, first, last, actor.id, created.id);
      }
      await tx.auditLog.create({
        data: {
          action: "SHIFT_CREATED",
          tableName: "Shift",
          recordId: created.id,
          userId: actor.id,
          payloadOld: Prisma.JsonNull,
          payloadNew: json(created),
        },
      });
      return { success: true as const, data: created };
    });
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Erreur inattendue." };
  }
}

export async function respondToReplacementRequest(
  requestId: string,
  accepted: boolean,
): Promise<RestaurantActionResult<Shift | ShiftReplacementRequest>> {
  try {
    refreshViews();
    const user = await getCurrentUser();
    if (!user) return { success: false, error: "Accès réservé au salarié concerné." };
    ({ requestId, accepted } = ReplacementResponseSchema.parse({ requestId, accepted }));
    return await prisma.$transaction(async (tx) => {
      const initialRequest = await tx.shiftReplacementRequest.findUnique({
        where: { id: requestId },
      });
      if (!initialRequest) return { success: false as const, error: "Cette demande n'existe plus." };
      await tx.$queryRaw`SELECT id FROM "Shift" WHERE id = ${initialRequest.shiftId} FOR UPDATE`;
      const request = await tx.shiftReplacementRequest.findUnique({
        where: { id: requestId },
        include: { shift: true },
      });
      if (!request || request.shift.userId !== user.id || request.status !== "EN_ATTENTE") {
        return { success: false as const, error: "Cette demande n'est plus en attente ou ne vous concerne pas." };
      }
      if (request.shift.leaveAction) {
        return { success: false as const, error: "Ce créneau attend une décision concernant un congé." };
      }
      const now = new Date();
      let updatedShift = request.shift;
      if (accepted) {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${request.proposedUserId} FOR UPDATE`;
        if ((await conflictingLeaves(tx, request.proposedUserId, request.shift.startTime, request.shift.endTime)).length) {
          return { success: false as const, error: "Le remplaçant a un congé validé sur ce créneau." };
        }
        const existing = await tx.shift.findMany({
          where: { userId: request.proposedUserId, status: { not: "ANNULE" }, ...shiftsAround(request.shift) },
          select: { startTime: true, endTime: true },
        });
        const violation = validateAssignment(existing, request.shift);
        if (violation) return { success: false as const, error: violation.error };
        updatedShift = await tx.shift.update({
          where: { id: request.shift.id },
          data: {
            userId: request.proposedUserId,
            status: "EN_ATTENTE_DEROGATION",
            isLateModification: true,
            derogationRequestedAt: now,
            derogationAcceptedAt: null,
            acknowledgedAt: null,
            planningVersion: request.shift.planningVersion + 1,
          },
        });
        await tx.auditLog.create({
          data: {
            action: "SHIFT_UPDATED",
            tableName: "Shift",
            recordId: request.shift.id,
            userId: user.id,
            payloadOld: json(request.shift),
            payloadNew: json(updatedShift),
          },
        });
        const otherRequests = await tx.shiftReplacementRequest.findMany({
          where: { shiftId: request.shift.id, status: "EN_ATTENTE", id: { not: request.id } },
        });
        for (const otherRequest of otherRequests) {
          const cancelled = await tx.shiftReplacementRequest.update({
            where: { id: otherRequest.id },
            data: { status: "ANNULEE", respondedAt: now },
          });
          await tx.auditLog.create({
            data: {
              action: "SHIFT_REPLACEMENT_CANCELLED",
              tableName: "ShiftReplacementRequest",
              recordId: otherRequest.id,
              userId: user.id,
              payloadOld: json(otherRequest),
              payloadNew: json(cancelled),
              timestamp: now,
            },
          });
        }
      }
      const updatedRequest = await tx.shiftReplacementRequest.update({
        where: { id: request.id },
        data: { status: accepted ? "ACCEPTEE" : "REFUSEE", respondedAt: now },
      });
      await tx.auditLog.create({
        data: {
          action: accepted ? "SHIFT_REPLACEMENT_ACCEPTED" : "SHIFT_REPLACEMENT_REFUSED",
          tableName: "ShiftReplacementRequest",
          recordId: request.id,
          userId: user.id,
          payloadOld: json(request),
          payloadNew: json(updatedRequest),
          timestamp: now,
        },
      });
      return { success: true as const, data: accepted ? updatedShift : updatedRequest };
    });
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Erreur inattendue." };
  }
}

export async function duplicateRestaurantWeek(
  sourceWeek: string,
  periodStart: string,
  periodEnd: string,
): Promise<RestaurantActionResult<{ createdCount: number; skippedCount: number; skipped: Record<string, number> }>> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    ({ sourceWeek, periodStart, periodEnd } = DuplicateRestaurantWeekSchema.parse({ sourceWeek, periodStart, periodEnd }));
    const source = new Date(`${sourceWeek}T12:00:00`);
    const start = new Date(`${periodStart}T12:00:00`);
    const end = new Date(`${periodEnd}T12:00:00`);
    if (end < start || differenceInCalendarDays(end, start) > 365) {
      return { success: false, error: "La période doit être comprise entre 1 jour et 1 an." };
    }

    return await prisma.$transaction(async (tx) => {
      const sourceDay = startOfWeek(toAppTime(source), { weekStartsOn: 1 });
      const sourceEnd = fromAppTime(addDays(sourceDay, 7));
      const sourceStart = fromAppTime(sourceDay);
      const sourceShifts = await tx.shift.findMany({
        where: {
          slotId: { not: null },
          startTime: { gte: sourceStart, lt: sourceEnd },
          status: { not: "ANNULE" },
        },
        orderBy: { startTime: "asc" },
      });
      if (sourceShifts.length === 0) {
        return { success: false as const, error: "Aucune affectation de créneau à dupliquer cette semaine." };
      }

      const activeSlots = await tx.restaurantSlot.findMany({ where: { isActive: true } });
      for (const slotId of activeSlots.map((slot) => slot.id).sort()) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`restaurant-slot:${slotId}`}, 0))`;
      }
      const userIds = [...new Set(sourceShifts.map((shift) => shift.userId))].sort();
      await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${Prisma.join(userIds)}) ORDER BY id FOR UPDATE`;

      // Tout est lu en une fois : dupliquer un mois ne doit pas coûter plusieurs requêtes par service.
      const period = {
        startTime: shiftDatesForDay(periodStart, "00:00", "23:59").startTime,
        endTime: shiftDatesForDay(periodEnd, "00:00", "23:59").endTime,
      };
      const around = shiftsAround(period);
      const [slots, users, closures, leaves, knownShifts] = await Promise.all([
        tx.restaurantSlot.findMany({ where: { isActive: true } }),
        tx.user.findMany({
          where: { id: { in: userIds }, role: { in: ["SALARIE", "MANAGER"] }, isActive: true }, select: { id: true },
        }),
        tx.restaurantClosure.findMany({ where: { date: { gte: leaveDate(periodStart), lte: leaveDate(periodEnd) } } }),
        tx.leaveRequest.findMany({
          where: {
            userId: { in: userIds }, status: "APPROUVE",
            startDate: { lte: leaveDate(format(addDays(end, 1), "yyyy-MM-dd")) }, endDate: { gte: leaveDate(periodStart) },
          },
        }),
        tx.shift.findMany({
          where: { status: { not: "ANNULE" }, ...around },
          select: { userId: true, slotId: true, startTime: true, endTime: true },
        }),
      ]);
      const slotById = new Map(slots.map((slot) => [slot.id, slot]));
      const activeUsers = new Set(users.map((user) => user.id));
      const closureByCell = new Map(closures.map((closure) => [`${closure.slotId}:${leaveKey(closure.date)}`, closure.isClosed]));
      // Une case déjà pourvue avant la duplication est laissée telle quelle.
      const filledCells = new Set(knownShifts.map((shift) => `${shift.slotId}:${appDayKey(shift.startTime)}`));
      const shiftsByUser = new Map<string, { startTime: Date; endTime: Date }[]>();
      for (const shift of knownShifts) {
        shiftsByUser.set(shift.userId, [...(shiftsByUser.get(shift.userId) ?? []), shift]);
      }

      const toCreate: Prisma.ShiftCreateManyInput[] = [];
      const skipped: Record<string, number> = {};
      const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
      for (let day = start; day <= end; day = addDays(day, 1)) {
        const dayString = format(day, "yyyy-MM-dd");
        const weekday = (day.getDay() + 6) % 7;
        for (const sourceShift of sourceShifts) {
          if (!sourceShift.slotId || (toAppTime(sourceShift.startTime).getDay() + 6) % 7 !== weekday) continue;
          const slot = slotById.get(sourceShift.slotId);
          const cell = `${sourceShift.slotId}:${dayString}`;
          if (!slot) { skip("poste archivé"); continue; }
          if (!activeUsers.has(sourceShift.userId)) { skip("salarié inactif"); continue; }
          if (closureByCell.get(cell) ?? slot.closedDays.includes(weekday + 1)) { skip("poste fermé"); continue; }
          if (filledCells.has(cell)) { skip("case déjà pourvue"); continue; }
          const times = shiftDatesForDay(dayString, formatAppTime(sourceShift.startTime), formatAppTime(sourceShift.endTime));
          if (leaves.some((leave) => leave.userId === sourceShift.userId && overlapsLeave(leave, times.startTime, times.endTime))) {
            skip("congé validé"); continue;
          }
          const near = shiftsAround(times);
          const known = shiftsByUser.get(sourceShift.userId) ?? [];
          if (validateAssignment(known.filter((shift) =>
            shift.startTime < near.startTime.lt && shift.endTime > near.endTime.gt), times)) {
            skip("règle HCR"); continue;
          }
          toCreate.push({ slotId: slot.id, userId: sourceShift.userId, ...times, status: "BROUILLON" });
          shiftsByUser.set(sourceShift.userId, [...known, times]);
        }
      }

      const created = await tx.shift.createManyAndReturn({ data: toCreate });
      await tx.auditLog.createMany({
        data: created.map((shift) => ({
          action: "SHIFT_CREATED", tableName: "Shift", recordId: shift.id, userId: actor.id, payloadNew: json(shift),
        })),
      });
      const createdCount = created.length;
      const skippedCount = Object.values(skipped).reduce((total, count) => total + count, 0);
      await tx.auditLog.create({
        data: {
          action: "RESTAURANT_WEEK_DUPLICATED",
          tableName: "Shift",
          recordId: "BATCH",
          userId: actor.id,
          payloadNew: { sourceWeek, periodStart, periodEnd, createdCount, skippedCount, skipped },
        },
      });
      return { success: true as const, data: { createdCount, skippedCount, skipped } };
    }, { maxWait: 10_000, timeout: 120_000 });
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Erreur inattendue." };
  }
}

export async function archiveRestaurantSlot(slotId: string): Promise<RestaurantActionResult<RestaurantSlot>> {
  try {
    refreshViews();
    const actor = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);
    slotId = IdSchema.parse(slotId);
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`restaurant-slot:${slotId}`}, 0))`;
      await tx.$queryRaw`SELECT id FROM "RestaurantSlot" WHERE id = ${slotId} FOR UPDATE`;
      const current = await tx.restaurantSlot.findUnique({ where: { id: slotId } });
      if (!current) return { success: false as const, error: "Créneau introuvable." };
      const shifts = await tx.shift.count({ where: { slotId } });
      if (shifts > 0) {
        return { success: false as const, error: "Ce poste possède des shifts historiques. Videz ses affectations avant de l'archiver." };
      }
      const updated = await tx.restaurantSlot.update({
        where: { id: slotId },
        data: { isActive: false },
      });
      await tx.auditLog.create({
        data: {
          action: "RESTAURANT_SLOT_ARCHIVED",
          tableName: "RestaurantSlot",
          recordId: slotId,
          userId: actor.id,
          payloadOld: json(current),
          payloadNew: json(updated),
        },
      });
      return { success: true as const, data: updated };
    });
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Erreur inattendue." };
  }
}
