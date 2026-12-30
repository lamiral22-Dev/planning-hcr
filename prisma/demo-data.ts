import type { PrismaClient } from "@prisma/client";
import { addDays, format } from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";
import { randomBytes, scryptSync } from "crypto";

const TIME_ZONE = "Europe/Paris";

function hash(secret: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(secret, salt, 64).toString("hex")}`;
}

/**
 * Efface toute la base puis charge un jeu de démonstration.
 * Utilisé par `prisma db seed` et par le bouton de réinitialisation du mode démo.
 */
export async function loadDemoData(prisma: PrismaClient): Promise<void> {
  await prisma.auditLog.deleteMany();
  await prisma.shiftSwap.deleteMany();
  await prisma.timeEntry.deleteMany();
  await prisma.shiftReplacementRequest.deleteMany();
  await prisma.restaurantClosure.deleteMany();
  await prisma.shift.deleteMany();
  await prisma.leaveRequest.deleteMany();
  await prisma.restaurantSlot.deleteMany();
  await prisma.kioskDevice.deleteMany();
  await prisma.user.deleteMany();

  const passwordHash = hash("password123");
  const createUser = (matricule: string, email: string, firstName: string, lastName: string,
    role: "SALARIE" | "MANAGER" | "SUPER_ADMIN", contractWeeklyHours: number, pin?: string) =>
    prisma.user.create({
      data: { matricule, email, firstName, lastName, role, contractWeeklyHours, passwordHash, pinHash: pin ? hash(pin) : null },
    });
  await createUser("ADM-001", "admin@resto.fr", "Camille", "Administrateur", "SUPER_ADMIN", 39);
  const manager = await createUser("MGR-001", "manager@resto.fr", "Alexandre", "Dupuis", "MANAGER", 39, "1590");
  const thomas = await createUser("SAL-001", "thomas@resto.fr", "Thomas", "Rousseau", "SALARIE", 35, "1357");
  const sarah = await createUser("SAL-002", "sarah@resto.fr", "Sarah", "Benali", "SALARIE", 35, "2468");

  await prisma.restaurantSlot.createMany({
    data: [
      { id: "slot-preparation", name: "Préparation", startTime: "08:00", endTime: "11:00", sortOrder: 0, closedDays: [6, 7] },
      { id: "slot-midi-1", name: "Midi 1", startTime: "11:00", endTime: "15:00", sortOrder: 1 },
      { id: "slot-midi-2", name: "Midi 2", startTime: "11:00", endTime: "15:00", sortOrder: 2 },
      { id: "slot-soir-1", name: "Soir 1", startTime: "18:00", endTime: "22:00", sortOrder: 3 },
      { id: "slot-soir-2", name: "Soir 2", startTime: "18:00", endTime: "22:00", sortOrder: 4 },
    ],
  });

  const now = new Date();
  const at = (dayOffset: number, time: string) =>
    fromZonedTime(`${format(addDays(toZonedTime(now, TIME_ZONE), dayOffset), "yyyy-MM-dd")}T${time}:00`, TIME_ZONE);
  const createShift = (userId: string, slotId: string, dayOffset: number, start: string, end: string, extra = {}) =>
    prisma.shift.create({
      data: { userId, slotId, startTime: at(dayOffset, start), endTime: at(dayOffset, end), status: "PUBLIE", ...extra },
    });

  // Aujourd'hui, à venir, et un ajout tardif qui attend l'accord de Thomas
  await createShift(thomas.id, "slot-midi-1", 0, "11:00", "15:00");
  await createShift(sarah.id, "slot-soir-1", 0, "18:00", "22:00");
  await createShift(sarah.id, "slot-midi-1", 3, "11:00", "15:00");
  await createShift(thomas.id, "slot-soir-1", 3, "18:00", "22:00", {
    status: "EN_ATTENTE_DEROGATION", isLateModification: true, derogationRequestedAt: now, planningVersion: 2,
  });

  // La semaine passée : un pointage conforme, et un retard déjà arbitré
  const onTime = await createShift(thomas.id, "slot-midi-1", -7, "11:00", "15:00", { acknowledgedAt: at(-14, "10:00") });
  await prisma.timeEntry.create({
    data: {
      shiftId: onTime.id, userId: thomas.id, qualification: "CONFORME",
      clockInTime: at(-7, "11:00"), rawClockOutTime: at(-7, "15:03"), roundedClockOutTime: at(-7, "15:00"),
    },
  });
  const late = await createShift(thomas.id, "slot-soir-1", -6, "18:00", "22:00", { acknowledgedAt: at(-14, "10:00") });
  await prisma.timeEntry.create({
    data: {
      shiftId: late.id, userId: thomas.id, qualification: "RETARD",
      clockInTime: at(-6, "18:25"), rawClockOutTime: at(-6, "22:00"), roundedClockOutTime: at(-6, "22:00"),
      correctedClockInTime: at(-6, "18:25"), correctedClockOutTime: at(-6, "22:00"),
      discrepancyReason: "Panne de transport signalée", arbitrationReason: "Retard validé de 25 minutes",
      managerId: manager.id, arbitratedAt: at(-5, "10:00"),
    },
  });
}
