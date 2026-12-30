/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  clockIn,
  clockOut,
  recordOperationalStatus,
  recordMissedClockIn,
  arbitrateTimeEntry,
} from "@/actions/time-actions";
import { prisma } from "@/lib/prisma";
import * as auth from "@/lib/auth";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    timeEntry: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    shift: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => {
      return cb(prisma);
    }),
  },
}));

describe("time-actions.ts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("pointage du salarié", () => {
    const HOUR = 3_600_000;
    const shiftAround = (startOffset: number, endOffset: number, data = {}) => ({
      id: "shift-1", userId: "sal-1", status: "PUBLIE",
      startTime: new Date(Date.now() + startOffset * HOUR), endTime: new Date(Date.now() + endOffset * HOUR), ...data,
    }) as any;
    const openEntry = (startOffset: number, shift: any) => ({
      id: "entry-1", userId: "sal-1", shiftId: shift?.id ?? null, shift,
      clockInTime: new Date(Date.now() + startOffset * HOUR), rawClockOutTime: null, arbitratedAt: null,
    }) as any;

    beforeEach(() => {
      vi.spyOn(auth, "getCurrentUser").mockResolvedValue({
        id: "sal-1", email: "sal@test.com", role: "SALARIE", firstName: "Lucas", lastName: "Chef",
      });
      vi.mocked(prisma.shift.findMany).mockResolvedValue([]);
      vi.mocked(prisma.timeEntry.findMany).mockResolvedValue([]);
      vi.mocked(prisma.timeEntry.create as any).mockImplementation(async ({ data }: any) => ({ id: "entry-1", ...data }));
      vi.mocked(prisma.timeEntry.update as any).mockImplementation(async ({ data }: any) => ({ id: "entry-1", ...data }));
    });

    it("rattache le service du moment et horodate côté serveur", async () => {
      vi.mocked(prisma.shift.findMany).mockResolvedValue([shiftAround(0.1, 4)]);
      const before = Date.now();
      expect(await clockIn()).toMatchObject({ success: true, data: { shiftId: "shift-1", userId: "sal-1" } });
      const { data } = vi.mocked(prisma.timeEntry.create).mock.calls[0][0] as any;
      expect(data.clockInTime.getTime()).toBeGreaterThanOrEqual(before);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "CLOCK_IN" }) }));
    });

    it("ne recherche que les services publiés du salarié connecté", async () => {
      await clockIn();
      expect(prisma.shift.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ userId: "sal-1", status: "PUBLIE" }),
      }));
    });

    it("refuse un deuxième pointage ouvert", async () => {
      vi.mocked(prisma.timeEntry.findMany).mockResolvedValue([openEntry(-1, null)]);
      expect(await clockIn()).toMatchObject({ success: false, code: "ALREADY_OPEN" });
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it("laisse pointer malgré une fin de service oubliée la veille", async () => {
      vi.mocked(prisma.timeEntry.findMany).mockResolvedValue([openEntry(-20, null)]);
      expect(await clockIn()).toMatchObject({ success: true });
    });

    it("enregistre un travail non prévu sans le rattacher à un service futur", async () => {
      vi.mocked(prisma.shift.findMany).mockResolvedValue([shiftAround(5, 9)]);
      expect(await clockIn()).toMatchObject({ success: true, data: { shiftId: null } });
    });

    it("clôture sans motif un service conforme, même si un autre service suit le lendemain", async () => {
      const shift = shiftAround(-4, -0.05);
      vi.mocked(prisma.timeEntry.findUnique).mockResolvedValue(openEntry(-4, shift));
      vi.mocked(prisma.shift.findMany).mockResolvedValue([shift, shiftAround(20, 24, { id: "shift-2" })]);
      expect(await clockOut({ timeEntryId: "entry-1" })).toMatchObject({ success: true, data: { qualification: "CONFORME" } });
    });

    it("pointe en une fois deux services qui se suivent", async () => {
      const prep = shiftAround(-7, -4);
      vi.mocked(prisma.timeEntry.findUnique).mockResolvedValue(openEntry(-7, prep));
      vi.mocked(prisma.shift.findMany).mockResolvedValue([prep, shiftAround(-4, 0, { id: "midi" })]);
      expect(await clockOut({ timeEntryId: "entry-1" })).toMatchObject({ success: true, data: { qualification: "CONFORME" } });
    });

    it("exige un motif puis signale l'écart au manager", async () => {
      const shift = shiftAround(-6, -2);
      vi.mocked(prisma.timeEntry.findUnique).mockResolvedValue(openEntry(-6, shift));
      vi.mocked(prisma.shift.findMany).mockResolvedValue([shift]);
      expect(await clockOut({ timeEntryId: "entry-1", discrepancyReason: "  " })).toMatchObject({ success: false, code: "REASON_REQUIRED" });
      expect(prisma.timeEntry.update).not.toHaveBeenCalled();
      expect(await clockOut({ timeEntryId: "entry-1", discrepancyReason: "Coup de feu" })).toMatchObject({
        success: true, data: { qualification: "HEURES_MODIFIEES", discrepancyReason: "Coup de feu", roundedClockOutTime: expect.any(Date) },
      });
    });

    it("qualifie en retard une arrivée tardive", async () => {
      const shift = shiftAround(-4, 0);
      vi.mocked(prisma.timeEntry.findUnique).mockResolvedValue(openEntry(-3.4, shift));
      vi.mocked(prisma.shift.findMany).mockResolvedValue([shift]);
      expect(await clockOut({ timeEntryId: "entry-1", discrepancyReason: "Bus" })).toMatchObject({ success: true, data: { qualification: "RETARD" } });
    });

    it("renvoie au manager une fin de service oubliée", async () => {
      vi.mocked(prisma.timeEntry.findUnique).mockResolvedValue(openEntry(-20, null));
      expect(await clockOut({ timeEntryId: "entry-1", discrepancyReason: "Oubli" })).toMatchObject({ success: false, code: "FORGOTTEN_CLOCK_OUT" });
      expect(prisma.timeEntry.update).not.toHaveBeenCalled();
    });

    it("refuse de clôturer deux fois, ou pour quelqu'un d'autre", async () => {
      vi.mocked(prisma.timeEntry.findUnique).mockResolvedValue({ ...openEntry(-4, null), rawClockOutTime: new Date() });
      expect(await clockOut({ timeEntryId: "entry-1" })).toMatchObject({ success: false, code: "ALREADY_CLOSED" });
      vi.mocked(prisma.timeEntry.findUnique).mockResolvedValue({ ...openEntry(-4, null), userId: "autre" });
      expect(await clockOut({ timeEntryId: "entry-1" })).toMatchObject({ success: false, code: "FORBIDDEN" });
      expect((await clockOut({ timeEntryId: "" })).success).toBe(false);
      expect(prisma.timeEntry.update).not.toHaveBeenCalled();
    });
  });

  describe("recordOperationalStatus", () => {
    it("permet au manager d'enregistrer une absence/maladie à 0 heure", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "mgr-1",
        email: "mgr@test.com",
        role: "MANAGER",
        firstName: "Alice",
        lastName: "Directrice",
      });

      const shiftStart = new Date("2025-01-02T10:00:00Z");
      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "shift-absent",
        userId: "sal-1",
        startTime: shiftStart,
        endTime: new Date("2025-01-02T18:00:00Z"),
      } as any);

      vi.mocked(prisma.timeEntry.create as any).mockImplementation(async ({ data }: any) => {
        return { id: "entry-op", ...data };
      });

      const res = await recordOperationalStatus(
        "shift-absent",
        "MALADIE",
        "Arrêt maladie reçu par email"
      );

      expect(res.success).toBe(true);
      if (res.success) {
        const created = res.data as any;
        expect(created.clockInTime).toEqual(shiftStart);
        expect(created.rawClockOutTime).toEqual(shiftStart);
        expect(created.qualification).toBe("MALADIE");
        expect(created.arbitrationReason).toBe("Arrêt maladie reçu par email");
      }

      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "OPERATIONAL_STATUS_RECORDED",
          }),
        })
      );
    });
  });

  describe("statuts sans pointage", () => {
    beforeEach(() => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "mgr-1", email: "mgr@test.com", role: "MANAGER", firstName: "Alice", lastName: "Directrice",
      });
      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "shift-1", userId: "sal-1", startTime: new Date("2025-01-02T12:00:00Z"), endTime: new Date("2025-01-02T15:00:00Z"),
      } as any);
      vi.mocked(prisma.timeEntry.create as any).mockImplementation(async ({ data }: any) => ({ id: "e", ...data }));
    });

    it("refuse d'enregistrer un retard à 0 heure", async () => {
      expect((await recordOperationalStatus("shift-1", "RETARD" as any)).success).toBe(false);
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it("n'ajoute pas une absence à un service déjà pointé", async () => {
      vi.mocked(prisma.timeEntry.findFirst).mockResolvedValueOnce({ id: "deja" } as any);
      expect(await recordOperationalStatus("shift-1", "MALADIE")).toMatchObject({ success: false, code: "HAS_TIME_ENTRY" });
      expect(prisma.timeEntry.create).not.toHaveBeenCalled();
    });

    it("compte les heures réelles d'un retard saisi par le manager", async () => {
      vi.mocked(prisma.timeEntry.findFirst).mockResolvedValueOnce(null);
      expect(await recordMissedClockIn({
        shiftId: "shift-1", actualStartTime: new Date("2025-01-02T12:40:00Z"), actualEndTime: new Date("2025-01-02T15:00:00Z"), reason: "Arrivé en retard",
      })).toMatchObject({ success: true, data: {
        qualification: "RETARD", correctedClockInTime: new Date("2025-01-02T12:40:00Z"), correctedClockOutTime: new Date("2025-01-02T15:00:00Z"),
      } });
    });
  });

  describe("recordMissedClockIn", () => {
    it("enregistre un oubli de pointage avec heures effectives conformes et audit log", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "mgr-1",
        email: "mgr@test.com",
        role: "MANAGER",
        firstName: "Alice",
        lastName: "Directrice",
      });

      const shiftStart = new Date("2025-01-02T12:00:00Z");
      const shiftEnd = new Date("2025-01-02T15:00:00Z");

      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "shift-missed-1",
        userId: "sal-1",
        startTime: shiftStart,
        endTime: shiftEnd,
      } as any);

      vi.mocked(prisma.timeEntry.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.timeEntry.create as any).mockImplementation(async ({ data }: any) => {
        return { id: "entry-missed-1", ...data };
      });

      const res = await recordMissedClockIn({
        shiftId: "shift-missed-1",
        actualStartTime: shiftStart,
        actualEndTime: shiftEnd,
        reason: "Oubli de badgeage en début et fin de service",
      });

      expect(res.success).toBe(true);
      if (res.success) {
        const created = res.data as any;
        expect(created.qualification).toBe("CONFORME");
        expect(created.clockInTime).toEqual(shiftStart);
        expect(created.rawClockOutTime).toEqual(shiftEnd);
        expect(created.discrepancyReason).toBe("Oubli de badgeage en début et fin de service");
      }

      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "MISSED_CLOCK_IN_RECORDED",
          }),
        })
      );
    });

    it("qualifie en HEURES_MODIFIEES et met à jour si un TimeEntry existait déjà (anti-collision)", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "mgr-1",
        email: "mgr@test.com",
        role: "MANAGER",
        firstName: "Alice",
        lastName: "Directrice",
      });

      const shiftStart = new Date("2025-01-02T12:00:00Z");
      const shiftEnd = new Date("2025-01-02T15:00:00Z");

      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "shift-missed-2",
        userId: "sal-1",
        startTime: shiftStart,
        endTime: shiftEnd,
      } as any);

      const existingEntry = {
        id: "existing-entry-1",
        shiftId: "shift-missed-2",
        userId: "sal-1",
        clockInTime: shiftStart,
        rawClockOutTime: null,
      };
      vi.mocked(prisma.timeEntry.findFirst).mockResolvedValue(existingEntry as any);
      vi.mocked(prisma.timeEntry.update as any).mockImplementation(async ({ data }: any) => {
        return { ...existingEntry, ...data };
      });

      const actualEndDifferent = new Date("2025-01-02T16:00:00Z");

      const res = await recordMissedClockIn({
        shiftId: "shift-missed-2",
        actualStartTime: shiftStart,
        actualEndTime: actualEndDifferent,
        reason: "Prolongation d'une heure convenue",
      });

      expect(res.success).toBe(true);
      if (res.success) {
        const updated = res.data as any;
        expect(updated.qualification).toBe("HEURES_MODIFIEES");
        expect(updated.correctedClockOutTime).toBeDefined();
      }

      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "MISSED_CLOCK_IN_UPDATED",
          }),
        })
      );
    });

    it("échoue si le motif de régularisation est vide", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "mgr-1",
        email: "mgr@test.com",
        role: "MANAGER",
        firstName: "Alice",
        lastName: "Directrice",
      });

      const res = await recordMissedClockIn({
        shiftId: "shift-missed-3",
        actualStartTime: new Date(),
        actualEndTime: new Date(),
        reason: "",
      });

      expect(res.success).toBe(false);
    });
  });

  describe("arbitrateTimeEntry", () => {
    it("préserve le pointage brut initial et consigne la rectification managériale dans AuditLog", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "mgr-1",
        email: "mgr@test.com",
        role: "MANAGER",
        firstName: "Alice",
        lastName: "Directrice",
      });

      const originalClockIn = new Date("2025-01-02T08:00:00Z");
      const originalClockOut = new Date("2025-01-02T17:10:00Z");

      const existingEntry = {
        id: "entry-456",
        userId: "sal-1",
        clockInTime: originalClockIn,
        rawClockOutTime: originalClockOut,
        qualification: "CONFORME",
      };

      vi.mocked(prisma.timeEntry.findUnique).mockResolvedValue(existingEntry as any);
      vi.mocked(prisma.timeEntry.update as any).mockImplementation(async ({ data }: any) => {
        return { ...existingEntry, ...data };
      });

      const correctedClockOut = new Date("2025-01-02T16:30:00Z");

      const res = await arbitrateTimeEntry({
        timeEntryId: "entry-456",
        managerId: "mgr-1",
        qualification: "HEURES_MODIFIEES",
        arbitrationReason: "Départ anticipé autorisé par le chef de rang",
        correctedClockOutTime: correctedClockOut,
      });

      expect(res.success).toBe(true);
      if (res.success) {
        const arbitrated = res.data as any;
        // Données brutes préservées
        expect(arbitrated.clockInTime).toEqual(originalClockIn);
        expect(arbitrated.rawClockOutTime).toEqual(originalClockOut);
        // Données corrigées enregistrées
        expect(arbitrated.correctedClockOutTime).toEqual(correctedClockOut);
        expect(arbitrated.qualification).toBe("HEURES_MODIFIEES");
        expect(arbitrated.managerId).toBe("mgr-1");
      }

      // Vérification audit log
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "TIME_ENTRY_ARBITRATED",
            payloadOld: existingEntry,
          }),
        })
      );
    });
  });
});
