import { beforeEach, describe, expect, it, vi } from "vitest";
import { activateKiosk, kioskClock, kioskIdentify, revokeKiosk } from "@/actions/kiosk-actions";
import * as auth from "@/lib/auth";
import * as kiosk from "@/lib/kiosk";
import * as service from "@/lib/clocking-service";
import { prisma } from "@/lib/prisma";

vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: vi.fn(async (run: (tx: object) => unknown) => run({})) } }));

describe("actions de la tablette", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: object) => unknown) => run({})) as never);
    vi.spyOn(service, "startService").mockResolvedValue({ success: true, data: { shiftId: "s" } } as never);
  });

  it("refuse tout pointage depuis un appareil non autorisé, même avec un bon code", async () => {
    vi.spyOn(kiosk, "getKioskDevice").mockResolvedValue(null);
    const verify = vi.spyOn(kiosk, "verifyPin");
    expect(await kioskIdentify({ userId: "u", pin: "2580" })).toMatchObject({ success: false, code: "UNKNOWN_DEVICE" });
    expect(await kioskClock({ userId: "u", pin: "2580", action: "START" })).toMatchObject({ success: false, code: "UNKNOWN_DEVICE" });
    expect(verify).not.toHaveBeenCalled();
  });

  it("revérifie le code au moment de pointer", async () => {
    vi.spyOn(kiosk, "getKioskDevice").mockResolvedValue({ id: "d", name: "T" });
    vi.spyOn(kiosk, "verifyPin").mockResolvedValue({ success: false, error: "Code incorrect.", code: "WRONG_PIN" });
    expect(await kioskClock({ userId: "u", pin: "0000", action: "START" })).toMatchObject({ success: false, code: "WRONG_PIN" });
    expect(service.startService).not.toHaveBeenCalled();
  });

  it("n'accepte ni code incomplet ni action inconnue", async () => {
    expect((await kioskIdentify({ userId: "u", pin: "25" })).success).toBe(false);
    expect((await kioskClock({ userId: "u", pin: "2580", action: "AUTRE" as never })).success).toBe(false);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("réserve l'activation et le retrait aux administrateurs", async () => {
    const guard = vi.spyOn(auth, "requireUserWithRoles").mockRejectedValue(new Error("FORBIDDEN"));
    await expect(activateKiosk(new FormData())).rejects.toThrow("FORBIDDEN");
    await expect(revokeKiosk("d")).rejects.toThrow("FORBIDDEN");
    expect(guard.mock.calls).toEqual([[["SUPER_ADMIN"]], [["SUPER_ADMIN"]]]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
