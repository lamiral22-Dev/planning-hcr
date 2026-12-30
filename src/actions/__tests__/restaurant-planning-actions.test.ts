/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, format } from "date-fns";
import { assignRestaurantSlot, duplicateRestaurantWeek, respondToReplacementRequest, saveRestaurantSlot, toggleRestaurantClosure } from "@/actions/restaurant-planning-actions";
import { prisma } from "@/lib/prisma";
import * as auth from "@/lib/auth";
import { toAppTime } from "@/lib/time-utils";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    restaurantSlot: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    restaurantClosure: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), delete: vi.fn() },
    shiftReplacementRequest: { findFirst: vi.fn(), create: vi.fn() },
    user: { findFirst: vi.fn(), findMany: vi.fn() },
    shift: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), createManyAndReturn: vi.fn() },
    auditLog: { create: vi.fn(), createMany: vi.fn() },
    leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    companySettings: { findUnique: vi.fn().mockResolvedValue(null) },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    $transaction: vi.fn(async (callback: (tx: any) => Promise<any>) => callback(prisma)),
  },
}));

const manager = { id: "manager-1", email: "manager@test.fr", role: "MANAGER" as const, firstName: "Marc", lastName: "Manager" };

describe("restaurant-planning-actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(auth, "requireUserWithRoles").mockResolvedValue(manager);
    vi.mocked(prisma.user.findFirst).mockResolvedValue({ id: "employee-1", role: "SALARIE", isActive: true } as any);
    vi.mocked(prisma.restaurantClosure.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.restaurantSlot.findUnique).mockResolvedValue({
      id: "slot-1", name: "Préparation", startTime: "08:00", endTime: "11:00", closedDays: [], isActive: true,
    } as any);
  });

  it("crée et audite un poste de planning validé", async () => {
    const slot = { id: "slot-1", name: "Midi 3", startTime: "11:00", endTime: "15:00", closedDays: [], isActive: true };
    vi.mocked(prisma.restaurantSlot.create).mockResolvedValue(slot as any);

    expect(await saveRestaurantSlot({ ...slot, id: undefined })).toMatchObject({ success: true });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: "RESTAURANT_SLOT_CREATED", tableName: "RestaurantSlot", recordId: "slot-1" }),
    }));
  });

  it("rejette une réponse de remplacement non booléenne avant toute écriture", async () => {
    vi.spyOn(auth, "getCurrentUser").mockResolvedValue({
      id: "employee-1", email: "employee@test.fr", role: "SALARIE", firstName: "E", lastName: "S",
    });
    expect(await respondToReplacementRequest("request-1", "false" as unknown as boolean)).toMatchObject({ success: false });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("refuse l'affectation dans une case fermée", async () => {
    vi.mocked(prisma.restaurantSlot.findUnique).mockResolvedValue({
      id: "slot-1", name: "Préparation", startTime: "08:00", endTime: "11:00", closedDays: [1, 2, 3, 4, 5, 6, 7], isActive: true,
    } as any);
    const monday = format(addDays(toAppTime(new Date()), 7), "yyyy-MM-dd");

    expect(await assignRestaurantSlot({ slotId: "slot-1", userId: "employee-1", date: monday })).toMatchObject({
      success: false,
      error: "Ce créneau est fermé à cette date.",
    });
    expect(prisma.shift.create).not.toHaveBeenCalled();
  });

  it("contrôle les shifts du seul salarié affecté sans bloquer sur une ancienne amplitude", async () => {
    const date = format(addDays(toAppTime(new Date()), 30), "yyyy-MM-dd");
    const historicDay = format(addDays(toAppTime(new Date()), -30), "yyyy-MM-dd");
    vi.mocked(prisma.shift.findMany)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { startTime: new Date(`${historicDay}T07:00:00Z`), endTime: new Date(`${historicDay}T11:00:00Z`) },
        { startTime: new Date(`${historicDay}T18:00:00Z`), endTime: new Date(`${historicDay}T21:00:00Z`) },
      ] as any);
    vi.mocked(prisma.shift.create).mockResolvedValue({ id: "new-shift" } as any);

    expect(await assignRestaurantSlot({ slotId: "slot-1", userId: "employee-1", date })).toMatchObject({ success: true });
    expect(prisma.shift.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "employee-1", status: { not: "ANNULE" } }),
    }));
    expect(prisma.shift.create).toHaveBeenCalledOnce();
  });

  it("soumet un remplacement tardif à accord sans changer le shift initial", async () => {
    const day = format(addDays(toAppTime(new Date()), 2), "yyyy-MM-dd");
    const occupied = {
      id: "shift-1",
      slotId: "slot-1",
      userId: "employee-initial",
      startTime: new Date(`${day}T08:00:00Z`),
      endTime: new Date(`${day}T11:00:00Z`),
      status: "PUBLIE",
    };
    vi.mocked(prisma.restaurantSlot.findUnique).mockResolvedValue({
      id: "slot-1", name: "Préparation", startTime: "08:00", endTime: "11:00", closedDays: [], isActive: true,
    } as any);
    vi.mocked(prisma.shift.findMany).mockResolvedValue([occupied] as any);
    vi.mocked(prisma.shiftReplacementRequest.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.shiftReplacementRequest.create).mockResolvedValue({ ...occupied, id: "request-1" } as any);

    expect(await assignRestaurantSlot({ slotId: "slot-1", userId: "employee-1", date: day, replaceShiftId: "shift-1" })).toMatchObject({
      success: true,
      data: { requestId: "request-1", pending: true },
    });

    expect(prisma.shift.update).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: "SHIFT_REPLACEMENT_REQUESTED", recordId: "request-1" }),
    }));
  });

  it("garde en brouillon une affectation tardive tant que la semaine n'est pas publiée", async () => {
    const date = format(addDays(toAppTime(new Date()), 2), "yyyy-MM-dd");
    vi.mocked(prisma.shift.findMany).mockResolvedValue([]);
    vi.mocked(prisma.shift.create).mockResolvedValue({ id: "new" } as any);
    expect(await assignRestaurantSlot({ slotId: "slot-1", userId: "employee-1", date })).toMatchObject({ success: true });
    expect(prisma.shift.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: "BROUILLON", leaveAction: null }) });
  });

  it("réaffecte un brouillon sans demander l'accord de la personne pressentie", async () => {
    const day = format(addDays(toAppTime(new Date()), 2), "yyyy-MM-dd");
    const draft = { id: "s", slotId: "slot-1", userId: "autre", status: "BROUILLON", planningVersion: 1,
      startTime: new Date(`${day}T08:00:00Z`), endTime: new Date(`${day}T11:00:00Z`) };
    vi.mocked(prisma.shift.findMany).mockResolvedValueOnce([draft] as any).mockResolvedValueOnce([]);
    vi.mocked(prisma.shift.update).mockResolvedValue({ ...draft, userId: "employee-1" } as any);
    expect(await assignRestaurantSlot({ slotId: "slot-1", userId: "employee-1", date: day, replaceShiftId: "s" })).toMatchObject({ success: true });
    expect(prisma.shiftReplacementRequest.create).not.toHaveBeenCalled();
    expect(prisma.shift.update).toHaveBeenCalledOnce();
  });

  it("bloque une affectation sur congé sans arbitrage explicite", async () => {
      const date = format(addDays(toAppTime(new Date()), 2), "yyyy-MM-dd");
      vi.mocked(prisma.leaveRequest.findMany).mockResolvedValueOnce([{ id: "leave-1", startDate: new Date(`${date}T00:00:00Z`), endDate: new Date(`${date}T00:00:00Z`), dayPeriod: "JOURNEE_COMPLETE" }] as any);
      expect(await assignRestaurantSlot({ slotId: "slot-1", userId: "employee-1", date })).toMatchObject({
        success: false, code: "LEAVE_CONFLICT",
      });
      expect(prisma.shift.create).not.toHaveBeenCalled();
  });

  it("maintient le congé lors d'une affectation tardive jusqu'à l'accord", async () => {
      const date = format(addDays(toAppTime(new Date()), 2), "yyyy-MM-dd");
      vi.mocked(prisma.leaveRequest.findMany).mockResolvedValueOnce([{ id: "leave-1", startDate: new Date(`${date}T00:00:00Z`), endDate: new Date(`${date}T00:00:00Z`), dayPeriod: "JOURNEE_COMPLETE" }] as any);
      vi.mocked(prisma.shift.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.shift.findMany).mockResolvedValue([]);
      vi.mocked(prisma.shift.create).mockResolvedValue({ id: "shift-1" } as any);
      expect(await assignRestaurantSlot({ slotId: "slot-1", userId: "employee-1", date, forceOverrideLeave: true })).toMatchObject({ success: true });
      expect(prisma.shift.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
        status: "BROUILLON", leaveAction: "OVERRIDE", leaveRequestId: "leave-1",
      }) }));
  });

  it("trace la fermeture ponctuelle d'une case", async () => {
    vi.mocked(prisma.restaurantClosure.create).mockResolvedValue({ id: "closure-1" } as any);

    expect(await toggleRestaurantClosure("slot-1", "2026-11-23")).toMatchObject({
      success: true,
      data: { closed: true },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: "RESTAURANT_SLOT_CLOSED", recordId: "closure-1" }),
    }));
  });

  it("permet de rouvrir une date normalement fermée chaque semaine", async () => {
    const sunday = "2026-11-22";
    vi.mocked(prisma.restaurantSlot.findUnique).mockResolvedValue({
      id: "slot-1", name: "Préparation", startTime: "08:00", endTime: "11:00", closedDays: [6, 7], isActive: true,
    } as any);
    vi.mocked(prisma.restaurantClosure.create).mockResolvedValue({ id: "closure-open" } as any);

    expect(await toggleRestaurantClosure("slot-1", sunday)).toMatchObject({
      success: true,
      data: { closed: false },
    });
    expect(prisma.restaurantClosure.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ slotId: "slot-1", isClosed: false }),
    }));
  });

  it("ajoute une deuxième personne sur le même poste sans toucher à la première", async () => {
    const date = format(addDays(toAppTime(new Date()), 30), "yyyy-MM-dd");
    vi.mocked(prisma.shift.findMany)
      .mockResolvedValueOnce([{ id: "s1", userId: "autre", status: "PUBLIE" }] as any).mockResolvedValueOnce([]);
    vi.mocked(prisma.shift.create).mockResolvedValue({ id: "s2" } as any);
    expect(await assignRestaurantSlot({ slotId: "slot-1", userId: "employee-1", date })).toMatchObject({ success: true });
    expect(prisma.shift.create).toHaveBeenCalledOnce();
    expect(prisma.shift.update).not.toHaveBeenCalled();
    expect(prisma.shiftReplacementRequest.create).not.toHaveBeenCalled();
  });

  it("refuse de remplacer un service qui a quitté la case entre-temps", async () => {
    const date = format(addDays(toAppTime(new Date()), 30), "yyyy-MM-dd");
    vi.mocked(prisma.shift.findMany).mockResolvedValueOnce([]);
    expect(await assignRestaurantSlot({ slotId: "slot-1", userId: "employee-1", date, replaceShiftId: "parti" })).toMatchObject({ success: false });
    expect(prisma.shift.create).not.toHaveBeenCalled();
  });

  it("duplique toutes les personnes d'un poste et explique ce qui n'est pas recopié", async () => {
    const slot = { id: "slot-1", startTime: "11:00", endTime: "15:00", closedDays: [], isActive: true, requiredCount: 2 };
    const at = (day: string, hour: number) => new Date(`${day}T${hour}:00:00Z`);
    const source = ["a", "b"].map((userId) => ({ userId, slotId: "slot-1", startTime: at("2027-02-02", 10), endTime: at("2027-02-02", 14) }));
    vi.mocked(prisma.restaurantSlot.findMany).mockResolvedValue([slot] as any);
    vi.mocked(prisma.restaurantClosure.findMany).mockResolvedValue([]);
    vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: "a" }, { id: "b" }] as any);
    vi.mocked(prisma.leaveRequest.findMany).mockResolvedValueOnce([
      { userId: "b", startDate: new Date("2027-02-09T00:00:00Z"), endDate: new Date("2027-02-09T00:00:00Z"), dayPeriod: "JOURNEE_COMPLETE" },
    ] as any);
    // 1re lecture : semaine source ; 2e : services existants, dont une case déjà pourvue le 23
    vi.mocked(prisma.shift.findMany).mockResolvedValueOnce(source as any)
      .mockResolvedValueOnce([...source, { userId: "c", slotId: "slot-1", startTime: at("2027-02-23", 10), endTime: at("2027-02-23", 14) }] as any);
    vi.mocked(prisma.shift.createManyAndReturn).mockImplementation((async ({ data }: any) => data.map((row: any, id: number) => ({ id: String(id), ...row }))) as any);

    expect(await duplicateRestaurantWeek("2027-02-01", "2027-02-08", "2027-02-28")).toMatchObject({
      success: true, data: { createdCount: 3, skipped: { "congé validé": 1, "case déjà pourvue": 2 } },
    });
    const created = vi.mocked(prisma.shift.createManyAndReturn).mock.calls[0][0]!.data as any[];
    expect(created.map((row) => `${row.userId} ${row.startTime.toISOString()}`)).toEqual([
      "a 2027-02-09T10:00:00.000Z", "a 2027-02-16T10:00:00.000Z", "b 2027-02-16T10:00:00.000Z",
    ]);
    expect(created.every((row) => row.status === "BROUILLON")).toBe(true);
  });
});
