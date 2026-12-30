/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getKioskDevice, registerKiosk, verifyPin } from "@/lib/kiosk";
import { hashPassword } from "@/lib/password";
import { prisma } from "@/lib/prisma";
import { NewPinSchema } from "@/schemas/validations";

const cookie = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => cookie.value ? { value: cookie.value } : undefined }) }));
vi.mock("@/lib/prisma", () => ({ prisma: { kioskDevice: { findUnique: vi.fn(), create: vi.fn() } } }));

const now = new Date("2027-01-04T10:00:00Z");
const pinHash = hashPassword("2580");
const tx = { $queryRaw: vi.fn(), user: { findUnique: vi.fn(), update: vi.fn() }, auditLog: { create: vi.fn() } } as any;
const user = (data = {}) => ({ id: "u", firstName: "Lea", isActive: true, pinHash, pinFailedAttempts: 0, pinLockedUntil: null, ...data });

describe("code de la tablette", () => {
  beforeEach(() => vi.clearAllMocks());

  it("accepte le bon code et remet le compteur à zéro", async () => {
    tx.user.findUnique.mockResolvedValue(user({ pinFailedAttempts: 3 }));
    expect(await verifyPin(tx, "u", "2580", now)).toEqual({ success: true, firstName: "Lea" });
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: "u" }, data: { pinFailedAttempts: 0, pinLockedUntil: null } });
  });

  it("compte chaque erreur, puis bloque dix minutes à la cinquième", async () => {
    tx.user.findUnique.mockResolvedValue(user({ pinFailedAttempts: 3 }));
    expect(await verifyPin(tx, "u", "0000", now)).toMatchObject({ success: false, code: "WRONG_PIN", error: "Code incorrect. Encore 1 essai." });
    tx.user.findUnique.mockResolvedValue(user({ pinFailedAttempts: 4 }));
    expect(await verifyPin(tx, "u", "0000", now)).toMatchObject({ success: false, code: "PIN_LOCKED" });
    expect(tx.user.update).toHaveBeenLastCalledWith({ where: { id: "u" }, data: { pinFailedAttempts: 0, pinLockedUntil: new Date("2027-01-04T10:10:00Z") } });
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "PIN_LOCKED" }) });
  });

  it("refuse même le bon code pendant le blocage, puis l'accepte ensuite", async () => {
    tx.user.findUnique.mockResolvedValue(user({ pinLockedUntil: new Date("2027-01-04T10:05:00Z") }));
    expect(await verifyPin(tx, "u", "2580", now)).toMatchObject({ success: false, code: "PIN_LOCKED" });
    expect(await verifyPin(tx, "u", "2580", new Date("2027-01-04T10:06:00Z"))).toMatchObject({ success: true });
  });

  it("refuse un compte désactivé ou sans code", async () => {
    tx.user.findUnique.mockResolvedValue(user({ isActive: false }));
    expect(await verifyPin(tx, "u", "2580", now)).toMatchObject({ success: false, code: "NO_PIN" });
    tx.user.findUnique.mockResolvedValue(user({ pinHash: null }));
    expect(await verifyPin(tx, "u", "2580", now)).toMatchObject({ success: false, code: "NO_PIN" });
  });

  it("refuse les codes évidents à la création", () => {
    for (const pin of ["0000", "7777", "1234", "4321", "7890", "12a4", "123"]) expect(NewPinSchema.safeParse(pin).success).toBe(false);
    for (const pin of ["2580", "1590", "0412"]) expect(NewPinSchema.safeParse(pin).success).toBe(true);
  });
});

describe("tablette autorisée", () => {
  beforeEach(() => vi.clearAllMocks());

  it("ne conserve que le hachage du jeton et reconnaît l'appareil", async () => {
    vi.mocked(prisma.kioskDevice.create as any).mockImplementation(async ({ data }: any) => ({ id: "d", ...data }));
    const { device, token } = await registerKiosk(prisma as any, "Tablette", "admin");
    expect(JSON.stringify(device)).not.toContain(token);
    cookie.value = token;
    vi.mocked(prisma.kioskDevice.findUnique).mockResolvedValue({ ...device, revokedAt: null } as any);
    expect(await getKioskDevice()).toEqual({ id: "d", name: "Tablette" });
    expect(prisma.kioskDevice.findUnique).toHaveBeenCalledWith({ where: { tokenHash: device.tokenHash } });
  });

  it("refuse un appareil inconnu ou retiré", async () => {
    cookie.value = "x";
    vi.mocked(prisma.kioskDevice.findUnique).mockResolvedValue(null);
    expect(await getKioskDevice()).toBeNull();
    vi.mocked(prisma.kioskDevice.findUnique).mockResolvedValue({ id: "d", name: "T", revokedAt: now } as any);
    expect(await getKioskDevice()).toBeNull();
  });
});
