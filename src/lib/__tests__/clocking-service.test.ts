/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clockingStatus, endService, startService } from "@/lib/clocking-service";

const HOUR = 3_600_000;
const now = new Date("2027-01-04T14:00:00Z");
const tx = {
  shift: { findMany: vi.fn() },
  timeEntry: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  auditLog: { create: vi.fn() },
} as any;
const shift = (id: string, startOffset: number, endOffset: number) => ({
  id, startTime: new Date(now.getTime() + startOffset * HOUR), endTime: new Date(now.getTime() + endOffset * HOUR),
});
const open = (startOffset: number, planned: any = null) => ({
  id: "entry", userId: "u", shiftId: planned?.id ?? null, shift: planned,
  clockInTime: new Date(now.getTime() + startOffset * HOUR), rawClockOutTime: null, arbitratedAt: null,
});
const start = () => startService(tx, "u", "tablette", now);
const end = (reason?: string) => endService(tx, "u", "tablette", now, reason);

describe("pointage sur la tablette", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.shift.findMany.mockResolvedValue([]);
    tx.timeEntry.findMany.mockResolvedValue([]);
    tx.timeEntry.create.mockImplementation(async ({ data }: any) => ({ id: "entry", ...data }));
    tx.timeEntry.update.mockImplementation(async ({ data }: any) => ({ id: "entry", ...data }));
  });

  it("rattache le service publié du moment et trace la tablette utilisée", async () => {
    tx.shift.findMany.mockResolvedValue([shift("midi", 0.1, 4)]);
    expect(await start()).toMatchObject({ success: true, data: { shiftId: "midi", clockInTime: now } });
    expect(tx.shift.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: "u", status: "PUBLIE" }) }));
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "CLOCK_IN", userId: "u", payloadNew: expect.objectContaining({ kioskDeviceId: "tablette" }),
    }) });
  });

  it("refuse un deuxième pointage ouvert mais pas après un oubli la veille", async () => {
    tx.timeEntry.findMany.mockResolvedValue([open(-1)]);
    expect(await start()).toMatchObject({ success: false, code: "ALREADY_OPEN" });
    tx.timeEntry.findMany.mockResolvedValue([open(-20)]);
    expect(await start()).toMatchObject({ success: true });
    expect(tx.timeEntry.create).toHaveBeenCalledOnce();
  });

  it("enregistre un travail non prévu sans le rattacher à un service futur", async () => {
    tx.shift.findMany.mockResolvedValue([shift("soir", 5, 9)]);
    expect(await start()).toMatchObject({ success: true, data: { shiftId: null } });
  });

  it("clôture sans motif un service conforme, même suivi d'un autre le lendemain", async () => {
    const midi = shift("midi", -4, -0.05);
    tx.shift.findMany.mockResolvedValue([midi, shift("demain", 20, 24)]);
    tx.timeEntry.findMany.mockResolvedValue([open(-4, midi)]);
    expect(await end()).toMatchObject({ success: true, data: { qualification: "CONFORME", rawClockOutTime: now } });
  });

  it("pointe en une fois deux services qui se suivent", async () => {
    const prep = shift("prep", -7, -4);
    tx.shift.findMany.mockResolvedValue([prep, shift("midi", -4, 0)]);
    tx.timeEntry.findMany.mockResolvedValue([open(-7, prep)]);
    expect(await clockingStatus(tx, "u", now)).toMatchObject({ active: { plannedEnd: now }, shiftToClock: null });
    expect(await end()).toMatchObject({ success: true, data: { qualification: "CONFORME" } });
  });

  it("exige un motif puis signale l'écart au manager", async () => {
    const midi = shift("midi", -6, -2);
    tx.shift.findMany.mockResolvedValue([midi]);
    tx.timeEntry.findMany.mockResolvedValue([open(-6, midi)]);
    expect(await end()).toMatchObject({ success: false, code: "REASON_REQUIRED" });
    expect(tx.timeEntry.update).not.toHaveBeenCalled();
    expect(await end("Coup de feu")).toMatchObject({ success: true, data: { qualification: "HEURES_MODIFIEES", discrepancyReason: "Coup de feu" } });
  });

  it("qualifie en retard une arrivée tardive", async () => {
    const midi = shift("midi", -4, 0);
    tx.shift.findMany.mockResolvedValue([midi]);
    tx.timeEntry.findMany.mockResolvedValue([open(-3.4, midi)]);
    expect(await end("Bus")).toMatchObject({ success: true, data: { qualification: "RETARD" } });
  });

  it("ne termine rien quand aucun service n'est en cours", async () => {
    tx.timeEntry.findMany.mockResolvedValue([open(-20)]);
    expect(await end("Oubli")).toMatchObject({ success: false, code: "NOT_OPEN" });
    expect(tx.timeEntry.update).not.toHaveBeenCalled();
  });
});
