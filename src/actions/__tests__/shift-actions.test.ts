/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  updateShift,
  acknowledgePlanning,
  refuseDerogation,
  acceptDerogation,
  deleteShift,
  publishQuinzaine,
} from "@/actions/shift-actions";
import { prisma } from "@/lib/prisma";
import * as auth from "@/lib/auth";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    shift: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
      createMany: vi.fn(),
      findMany: vi.fn(),
    },
    companySettings: { findUnique: vi.fn().mockResolvedValue(null) },
    leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => {
      return cb(prisma);
    }),
  },
}));

describe("shift-actions.ts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Publication", () => {
    it("trace chaque changement et ignore un brouillon modifié entre la sélection et le verrou", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "manager", email: "manager@test.com", role: "MANAGER", firstName: "M", lastName: "M",
      });
      const start = new Date(Date.now() + 30 * 86400000);
      const end = new Date(start.getTime() + 7 * 86400000);
      const draft = { id: "a", startTime: start, status: "BROUILLON", planningVersion: 1 };
      vi.mocked(prisma.shift.findMany).mockResolvedValue([{ id: "a" }, { id: "b" }] as any);
      vi.mocked(prisma.shift.findUnique)
        .mockResolvedValueOnce(draft as any)
        .mockResolvedValueOnce({ ...draft, id: "b", status: "PUBLIE" } as any);
      vi.mocked(prisma.shift.update).mockResolvedValue({ ...draft, status: "PUBLIE", planningVersion: 2 } as any);

      expect(await publishQuinzaine(start, end)).toMatchObject({
        success: true, data: { publishedCount: 1, derogationCount: 0 },
      });
      expect(prisma.shift.update).toHaveBeenCalledTimes(1);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          action: "SHIFT_PUBLISHED", recordId: "a",
          payloadOld: expect.objectContaining({ status: "BROUILLON" }),
          payloadNew: expect.objectContaining({ status: "PUBLIE" }),
        }),
      }));
    });

    it("refuse une période invalide sans modifier de shift", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "manager", email: "manager@test.com", role: "MANAGER", firstName: "M", lastName: "M",
      });
      expect((await publishQuinzaine(new Date("2026-02-02"), new Date("2026-02-01"))).success).toBe(false);
      expect(prisma.shift.update).not.toHaveBeenCalled();
    });
  });

  describe("Suppression d'un shift", () => {
    it("refuse un salarié et ne supprime rien", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockRejectedValue(new Error("FORBIDDEN"));
      expect((await deleteShift("shift-1")).success).toBe(false);
      expect(prisma.shift.delete).not.toHaveBeenCalled();
    });

    it("bloque les shifts ayant des pointages ou échanges", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "manager", email: "manager@test.com", role: "MANAGER", firstName: "M", lastName: "M",
      });
      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "shift-1", _count: { timeEntries: 1, shiftSwaps: 0 },
      } as any);
      expect(await deleteShift("shift-1")).toMatchObject({ success: false, code: "HAS_TIME_ENTRIES" });
      expect(prisma.shift.delete).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
    });

    it("supprime et audite atomiquement le shift sans pointage", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "manager", email: "manager@test.com", role: "MANAGER", firstName: "M", lastName: "M",
      });
      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "shift-1", userId: "employee", _count: { timeEntries: 0, shiftSwaps: 0, replacementRequests: 0 },
      } as any);
      vi.mocked(prisma.shift.findUniqueOrThrow).mockResolvedValue({ id: "shift-1", userId: "employee" } as any);
      expect((await deleteShift("shift-1")).success).toBe(true);
      expect(prisma.shift.delete).toHaveBeenCalledWith({ where: { id: "shift-1" } });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ action: "SHIFT_DELETED", payloadOld: { id: "shift-1", userId: "employee" }, payloadNew: expect.anything() }),
      }));
    });
  });

  describe("Modification d'un service", () => {
    it("refuse la modification à un salarié", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockRejectedValue(new Error("FORBIDDEN: Privilèges insuffisants"));
      expect((await updateShift("shift-1", {})).success).toBe(false);
      expect(prisma.shift.update).not.toHaveBeenCalled();
    });

    it("bloque un horaire qui ne respecte plus les 11 h de repos", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({ id: "m", email: "m@test.com", role: "MANAGER", firstName: "M", lastName: "M" });
      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "s2", userId: "u", slotId: null, status: "PUBLIE", planningVersion: 1,
        startTime: new Date("2025-06-02T12:00:00Z"), endTime: new Date("2025-06-02T15:00:00Z"),
      } as any);
      vi.mocked(prisma.shift.findMany).mockResolvedValue([
        { id: "s1", startTime: new Date("2025-06-01T16:00:00Z"), endTime: new Date("2025-06-01T20:00:00Z") } as any,
      ]);
      expect(await updateShift("s2", { startTime: new Date("2025-06-02T06:00:00Z") })).toMatchObject({ success: false, code: "DAILY_REST_VIOLATION" });
      expect(prisma.shift.update).not.toHaveBeenCalled();
    });

    it("met à jour un shift et conserve l'ancien état dans AuditLog", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({
        id: "manager-1",
        email: "mgr@test.com",
        role: "MANAGER",
        firstName: "Marc",
        lastName: "Manager",
      });

      const existingShift = {
        id: "shift-to-update",
        userId: "user-1",
        startTime: new Date("2025-06-15T08:00:00Z"),
        endTime: new Date("2025-06-15T16:00:00Z"),
        status: "PUBLIE",
        planningVersion: 1,
      };

      vi.mocked(prisma.shift.findUnique).mockResolvedValue(existingShift as any);
      vi.mocked(prisma.shift.findMany).mockResolvedValue([]);
      vi.mocked(prisma.shift.update as any).mockImplementation(async ({ data }: any) => {
        return { ...existingShift, ...data };
      });

      const res = await updateShift("shift-to-update", {
        startTime: new Date("2025-06-15T09:00:00Z"),
        endTime: new Date("2025-06-15T17:00:00Z"),
      });

      expect(res.success).toBe(true);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "SHIFT_UPDATED",
            payloadOld: existingShift,
          }),
        })
      );
    });
  });

  describe("Émargement et acceptation de dérogation", () => {
    const employee = { id: "salarie-1", email: "sal@test.com", role: "SALARIE" as const, firstName: "Paul", lastName: "Salarie" };
    const published = (id: string, planningVersion: number, data = {}) => ({
      id, userId: "salarie-1", status: "PUBLIE", planningVersion, acknowledgedAt: null,
      startTime: new Date("2027-01-10T10:00:00Z"), endTime: new Date("2027-01-10T14:00:00Z"), ...data,
    }) as any;

    it("signe tous les services affichés en une fois, chacun dans sa version", async () => {
      vi.spyOn(auth, "getCurrentUser").mockResolvedValue(employee);
      vi.mocked(prisma.shift.findMany).mockResolvedValue([published("a", 2), published("b", 3)]);
      expect(await acknowledgePlanning({ shifts: [{ id: "a", planningVersion: 2 }, { id: "b", planningVersion: 3 }] }))
        .toEqual({ success: true, data: { signedCount: 2 } });
      expect(prisma.shift.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["a", "b"] } }, data: { acknowledgedAt: expect.any(Date) } });
      const { data } = vi.mocked(prisma.auditLog.createMany).mock.calls[0][0] as any;
      expect(data.map((log: any) => [log.action, log.recordId, log.payloadNew.acknowledgedVersion])).toEqual([
        ["SHIFT_ACKNOWLEDGED", "a", 2], ["SHIFT_ACKNOWLEDGED", "b", 3],
      ]);
    });

    it("ne signe rien si un service a changé ou appartient à quelqu'un d'autre", async () => {
      vi.spyOn(auth, "getCurrentUser").mockResolvedValue(employee);
      vi.mocked(prisma.shift.findMany).mockResolvedValue([published("a", 3)]);
      expect(await acknowledgePlanning({ shifts: [{ id: "a", planningVersion: 2 }] })).toMatchObject({ success: false, code: "PLANNING_CHANGED" });
      vi.mocked(prisma.shift.findMany).mockResolvedValue([]);
      expect(await acknowledgePlanning({ shifts: [{ id: "autre", planningVersion: 1 }] })).toMatchObject({ success: false });
      expect(prisma.shift.updateMany).not.toHaveBeenCalled();
    });

    describe("refus d'une modification tardive", () => {
      const pending = published("a", 5, { status: "EN_ATTENTE_DEROGATION", isLateModification: true });
      const old = { userId: "salarie-1", startTime: "2027-01-10T08:00:00.000Z", endTime: "2027-01-10T12:00:00.000Z" };
      beforeEach(() => {
        vi.spyOn(auth, "getCurrentUser").mockResolvedValue(employee);
        vi.mocked(prisma.shift.findUnique).mockResolvedValue(pending);
        vi.mocked(prisma.shift.findFirst).mockResolvedValue(null);
        vi.mocked(prisma.shift.update as any).mockImplementation(async ({ data }: any) => ({ ...pending, ...data }));
      });

      it("rétablit le dernier horaire publié, même après plusieurs modifications en attente", async () => {
        vi.mocked(prisma.auditLog.findMany).mockResolvedValue([
          { payloadOld: { ...old, status: "EN_ATTENTE_DEROGATION", startTime: "2027-01-10T09:00:00.000Z" } },
          { payloadOld: { ...old, status: "PUBLIE", acknowledgedAt: "2027-01-01T10:00:00.000Z" } },
        ] as any);
        expect(await refuseDerogation({ shiftId: "a", planningVersion: 5, comment: "Cours" })).toEqual({ success: true, data: { restored: true } });
        expect(prisma.shift.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
          status: "PUBLIE", startTime: new Date(old.startTime), endTime: new Date(old.endTime),
          acknowledgedAt: new Date("2027-01-01T10:00:00.000Z"), isLateModification: false, planningVersion: 6,
        }) }));
        expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "DEROGATION_REFUSED" }) }));
      });

      it("retire un service ajouté tardivement", async () => {
        vi.mocked(prisma.auditLog.findMany).mockResolvedValue([{ payloadOld: { ...old, status: "BROUILLON" } }] as any);
        expect(await refuseDerogation({ shiftId: "a", planningVersion: 5 })).toEqual({ success: true, data: { restored: false } });
        expect(prisma.shift.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "ANNULE" }) }));
      });

      it("ne reprend jamais l'horaire d'un autre salarié", async () => {
        vi.mocked(prisma.auditLog.findMany).mockResolvedValue([{ payloadOld: { ...old, userId: "autre", status: "PUBLIE" } }] as any);
        expect(await refuseDerogation({ shiftId: "a", planningVersion: 5 })).toMatchObject({ data: { restored: false } });
      });

      it("refuse une version périmée", async () => {
        expect((await refuseDerogation({ shiftId: "a", planningVersion: 4 })).success).toBe(false);
        expect(prisma.shift.update).not.toHaveBeenCalled();
      });
    });

    it.each([
      ["PUBLIE", 30, "PUBLIE"],
      ["PUBLIE", 2, "EN_ATTENTE_DEROGATION"],
      ["BROUILLON", 2, "BROUILLON"],
    ])("un service %s modifié à J+%i devient %s et doit être signé à nouveau", async (status, days, expected) => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({ ...employee, id: "m", role: "MANAGER" });
      const start = new Date(Date.now() + days * 86_400_000); start.setUTCHours(10, 0, 0, 0);
      const current = published("a", 1, { status, acknowledgedAt: new Date(), startTime: start, endTime: new Date(start.getTime() + 4 * 3_600_000) });
      vi.mocked(prisma.shift.findUnique).mockResolvedValue(current);
      vi.mocked(prisma.shift.findMany).mockResolvedValue([]);
      vi.mocked(prisma.shift.update as any).mockImplementation(async ({ data }: any) => ({ ...current, ...data }));
      expect(await updateShift("a", { endTime: new Date(start.getTime() + 5 * 3_600_000) })).toMatchObject({
        success: true, data: { status: expected, acknowledgedAt: null, planningVersion: 2 },
      });
    });

    it("conserve la signature si l'enregistrement ne change rien", async () => {
      vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue({ ...employee, id: "m", role: "MANAGER" });
      const current = published("a", 1, { slotId: null, acknowledgedAt: new Date() });
      vi.mocked(prisma.shift.findUnique).mockResolvedValue(current);
      expect((await updateShift("a", { startTime: current.startTime, endTime: current.endTime })).success).toBe(true);
      expect(prisma.shift.update).not.toHaveBeenCalled();
    });

    it("enregistre l'acceptation de dérogation et repasse le shift en PUBLIE", async () => {
      vi.spyOn(auth, "getCurrentUser").mockResolvedValue({
        id: "salarie-1",
        email: "sal@test.com",
        role: "SALARIE",
        firstName: "Paul",
        lastName: "Salarie",
      });

      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "shift-123",
        userId: "salarie-1",
        status: "EN_ATTENTE_DEROGATION",
        planningVersion: 1,
      } as any);

      vi.mocked(prisma.shift.update as any).mockImplementation(async ({ data }: any) => {
        return { id: "shift-123", ...data };
      });

      const res = await acceptDerogation({
        shiftId: "shift-123",
        comment: "D'accord pour dépanner",
        planningVersion: 1,
      });

      expect(res.success).toBe(true);
      expect(prisma.shift.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: "PUBLIE",
            derogationComment: "D'accord pour dépanner",
          }),
        })
      );
    });

    it("refuse une version périmée sans libérer le créneau", async () => {
      vi.spyOn(auth, "getCurrentUser").mockResolvedValue({
        id: "salarie-1", email: "sal@test.com", role: "SALARIE", firstName: "Paul", lastName: "Salarie",
      });
      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "shift-123", userId: "salarie-1", status: "EN_ATTENTE_DEROGATION",
        planningVersion: 4, leaveAction: "RELEASE", leaveRequestId: "leave",
      } as any);
      expect(await acceptDerogation({ shiftId: "shift-123", planningVersion: 3 })).toMatchObject({ success: false });
      expect(prisma.shift.update).not.toHaveBeenCalled();
    });

    it("libère le shift lié au congé uniquement lors de l'accord de son salarié", async () => {
      vi.spyOn(auth, "getCurrentUser").mockResolvedValue({
        id: "salarie-1", email: "sal@test.com", role: "SALARIE", firstName: "Paul", lastName: "Salarie",
      });
      vi.mocked(prisma.shift.findUnique).mockResolvedValue({
        id: "shift-123", userId: "salarie-1", status: "EN_ATTENTE_DEROGATION",
        planningVersion: 4, leaveAction: "RELEASE", leaveRequestId: "leave",
      } as any);
      vi.mocked(prisma.shift.update as any).mockImplementation(async ({ data }: any) => ({ id: "shift-123", ...data }));
      expect(await acceptDerogation({ shiftId: "shift-123", planningVersion: 4 })).toMatchObject({ success: true });
      expect(prisma.shift.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "ANNULE", derogationAcceptedAt: expect.any(Date) }) }));
      expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "DEROGATION_ACCEPTED", userId: "salarie-1" }) }));
    });
  });
});
