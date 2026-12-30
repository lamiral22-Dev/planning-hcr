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

  // Un restaurant fictif : un responsable, deux CDI et deux étudiants. Mot de passe commun : password123.
  const now = new Date();
  const today = toZonedTime(now, TIME_ZONE);
  const passwordHash = hash("password123");
  const hiredAt = addDays(now, -240);
  const createUser = (matricule: string, email: string, firstName: string, lastName: string,
    role: "SALARIE" | "MANAGER" | "SUPER_ADMIN", contractWeeklyHours: number, pin?: string) =>
    prisma.user.create({
      data: {
        matricule, email, firstName, lastName, role, contractWeeklyHours, passwordHash,
        pinHash: pin ? hash(pin) : null, createdAt: hiredAt,
      },
    });
  await createUser("ADM-001", "admin@resto.fr", "Camille", "Administrateur", "SUPER_ADMIN", 39);
  const alexandre = await createUser("MGR-001", "manager@resto.fr", "Alexandre", "Dupuis", "MANAGER", 39, "1590");
  const thomas = await createUser("SAL-001", "thomas@resto.fr", "Thomas", "Rousseau", "SALARIE", 35, "1357");
  const sarah = await createUser("SAL-002", "sarah@resto.fr", "Sarah", "Benali", "SALARIE", 35, "2468");
  const lea = await createUser("SAL-003", "lea@resto.fr", "Léa", "Morin", "SALARIE", 20, "3690");
  const noe = await createUser("SAL-004", "noe@resto.fr", "Noé", "Garnier", "SALARIE", 15, "4812");

  const slots = {
    cuisineMidi: { id: "slot-cuisine-midi", name: "Cuisine midi", startTime: "10:00", endTime: "15:00", requiredCount: 1 },
    salleMidi: { id: "slot-salle-midi", name: "Salle midi", startTime: "11:00", endTime: "15:00", requiredCount: 2 },
    cuisineSoir: { id: "slot-cuisine-soir", name: "Cuisine soir", startTime: "17:30", endTime: "22:30", requiredCount: 1 },
    salleSoir: { id: "slot-salle-soir", name: "Salle soir", startTime: "18:00", endTime: "22:30", requiredCount: 2 },
  };
  type SlotKey = keyof typeof slots;
  // Fermé le dimanche et le lundi (1 = lundi, 7 = dimanche)
  await prisma.restaurantSlot.createMany({
    data: Object.values(slots).map((slot, sortOrder) => ({ ...slot, sortOrder, closedDays: [1, 7] })),
  });

  // Semaine type, du mardi (1) au samedi (5)
  const week: [day: number, slot: SlotKey, people: { id: string }[]][] = [
    [1, "cuisineMidi", [thomas]], [1, "salleMidi", [alexandre, sarah]], [1, "cuisineSoir", [alexandre]], [1, "salleSoir", [lea, noe]],
    [2, "cuisineMidi", [thomas]], [2, "salleMidi", [alexandre, sarah]], [2, "cuisineSoir", [alexandre]], [2, "salleSoir", [lea, noe]],
    [3, "cuisineMidi", [thomas]], [3, "salleMidi", [alexandre, sarah]], [3, "cuisineSoir", [alexandre]], [3, "salleSoir", [sarah, noe]],
    [4, "cuisineMidi", [thomas]], [4, "salleMidi", [sarah, lea]], [4, "cuisineSoir", [thomas]], [4, "salleSoir", [sarah, alexandre]],
    [5, "cuisineMidi", [alexandre]], [5, "salleMidi", [sarah, noe]], [5, "cuisineSoir", [thomas]], [5, "salleSoir", [sarah, lea]],
  ];
  const monday = addDays(today, -((today.getDay() + 6) % 7));
  const dayKey = (weekOffset: number, day: number) => format(addDays(monday, weekOffset * 7 + day), "yyyy-MM-dd");
  const at = (key: string, time: string) => fromZonedTime(`${key}T${time}:00`, TIME_ZONE);
  const shiftId = (weekOffset: number, day: number, slot: SlotKey, person: { id: string }) =>
    `demo-${weekOffset}-${day}-${slot}-${person.id}`;

  // Deux semaines passées, la semaine en cours et la suivante publiées, la dernière en brouillon
  const shifts = [-2, -1, 0, 1, 2].flatMap((weekOffset) => week.flatMap(([day, slot, people]) => people.map((person) => ({
    id: shiftId(weekOffset, day, slot, person),
    userId: person.id,
    slotId: slots[slot].id,
    startTime: at(dayKey(weekOffset, day), slots[slot].startTime),
    endTime: at(dayKey(weekOffset, day), slots[slot].endTime),
    status: weekOffset === 2 ? "BROUILLON" as const : "PUBLIE" as const,
    // Semaine en cours signée par tous ; la suivante par Sarah seulement
    acknowledgedAt: weekOffset <= 0 || (weekOffset === 1 && person.id === sarah.id) ? at(dayKey(weekOffset - 2, 3), "10:00") : null,
  }))));
  await prisma.shift.createMany({ data: shifts });

  // Changement tardif : Thomas doit donner son accord pour finir plus tard vendredi prochain
  await prisma.shift.update({
    where: { id: shiftId(1, 4, "cuisineSoir", thomas) },
    data: {
      endTime: at(dayKey(1, 4), "23:00"), status: "EN_ATTENTE_DEROGATION", acknowledgedAt: null,
      isLateModification: true, derogationRequestedAt: now, planningVersion: 2,
    },
  });
  // Noé a refusé un service ajouté tard : le poste est à pourvoir
  const before = await prisma.shift.findUniqueOrThrow({ where: { id: shiftId(1, 2, "salleSoir", noe) } });
  const refused = await prisma.shift.update({
    where: { id: before.id }, data: { status: "ANNULE", derogationComment: "J'ai un examen le lendemain" },
  });
  await prisma.auditLog.create({
    data: {
      action: "DEROGATION_REFUSED", tableName: "Shift", recordId: refused.id, userId: noe.id, timestamp: now,
      payloadOld: JSON.parse(JSON.stringify(before)), payloadNew: JSON.parse(JSON.stringify(refused)),
    },
  });

  // Pointages de tous les services terminés, avec quelques écarts à trancher par le manager
  const clocked = (id: string, start: Date, end: Date) => ({
    shiftId: id, userId: shifts.find((shift) => shift.id === id)!.userId,
    clockInTime: start, rawClockOutTime: end as Date | null, roundedClockOutTime: end as Date | null,
    qualification: "CONFORME" as "CONFORME" | "RETARD" | "HEURES_MODIFIEES", discrepancyReason: null as string | null,
    correctedClockInTime: null as Date | null, correctedClockOutTime: null as Date | null,
    arbitrationReason: null as string | null, managerId: null as string | null, arbitratedAt: null as Date | null,
  });
  const notClocked = shiftId(-1, 5, "salleMidi", noe);
  const entries = new Map(shifts
    .filter((shift) => shift.endTime <= now && shift.id !== notClocked)
    .map((shift) => [shift.id, clocked(shift.id, shift.startTime, shift.endTime)]));
  Object.assign(entries.get(shiftId(-1, 1, "salleMidi", sarah))!, {
    clockInTime: at(dayKey(-1, 1), "11:25"), qualification: "RETARD", discrepancyReason: "Retard de transport",
  });
  Object.assign(entries.get(shiftId(-1, 4, "cuisineSoir", thomas))!, {
    rawClockOutTime: at(dayKey(-1, 4), "23:15"), roundedClockOutTime: at(dayKey(-1, 4), "23:15"),
    qualification: "HEURES_MODIFIEES", discrepancyReason: "Service prolongé",
  });
  Object.assign(entries.get(shiftId(-1, 2, "salleSoir", lea))!, { rawClockOutTime: null, roundedClockOutTime: null });
  Object.assign(entries.get(shiftId(-2, 3, "salleSoir", noe))!, {
    clockInTime: at(dayKey(-2, 3), "18:20"), qualification: "RETARD", discrepancyReason: "Cours terminé en retard",
    correctedClockInTime: at(dayKey(-2, 3), "18:20"), correctedClockOutTime: at(dayKey(-2, 3), "22:30"),
    arbitrationReason: "Retard constaté", managerId: alexandre.id, arbitratedAt: at(dayKey(-2, 4), "10:00"),
  });
  await prisma.timeEntry.createMany({ data: [...entries.values()] });

  // Échanges : un accepté par la collègue, à valider par le manager ; un autre qui attend sa réponse
  await prisma.shiftSwap.createMany({
    data: [
      {
        shiftId: shiftId(1, 5, "salleMidi", noe), requesterId: noe.id, targetUserId: lea.id,
        status: "EN_ATTENTE_MANAGER", reason: "Repas de famille", peerApprovedAt: now,
      },
      {
        shiftId: shiftId(1, 3, "salleSoir", sarah), requesterId: sarah.id, targetUserId: lea.id,
        status: "EN_ATTENTE_EQUIPIER", reason: "Rendez-vous le soir",
      },
    ],
  });

  // Congés : une demande qui touche des services en brouillon, une demande simple, un congé validé
  const day = (weekOffset: number, offset: number) => new Date(`${dayKey(weekOffset, offset)}T00:00:00.000Z`);
  await prisma.leaveRequest.createMany({
    data: [
      { userId: thomas.id, type: "CP", startDate: day(2, 4), endDate: day(2, 5), reason: "Mariage d'un ami" },
      { userId: lea.id, type: "REPOS", startDate: day(3, 1), endDate: day(3, 1), reason: "Examen" },
      { userId: sarah.id, type: "CP", startDate: day(3, 1), endDate: day(3, 5), status: "APPROUVE", reviewedById: alexandre.id },
    ],
  });
}
