"use server";

import { redirect } from "next/navigation";
import { clockingStatus, endService, startService, type ClockingStatus } from "@/lib/clocking-service";
import { closeSession, requireUserWithRoles } from "@/lib/auth";
import { getKioskDevice, registerKiosk, setKioskCookie, verifyPin } from "@/lib/kiosk";
import { prisma } from "@/lib/prisma";
import { refreshViews } from "@/lib/refresh-views";
import { IdSchema, KioskClockSchema, KioskIdentifySchema, KioskNameSchema } from "@/schemas/validations";

type Failure = { success: false; error: string; code?: string };

const UNKNOWN_DEVICE: Failure = {
  success: false, code: "UNKNOWN_DEVICE", error: "Cette tablette n'est plus autorisée. Un administrateur doit la réactiver.",
};
const UNEXPECTED: Failure = { success: false, code: "UNEXPECTED", error: "Le pointage n'a pas été enregistré. Réessayez." };

/** Ouvre l'écran d'une personne après vérification de son code. N'enregistre aucun pointage. */
export async function kioskIdentify(input: { userId: string; pin: string }): Promise<{ success: true; data: ClockingStatus } | Failure> {
  const parsed = KioskIdentifySchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Le code comporte 4 chiffres." };
  const device = await getKioskDevice();
  if (!device) return UNKNOWN_DEVICE;
  try {
    const now = new Date();
    return await prisma.$transaction(async (tx) => {
      const identity = await verifyPin(tx, parsed.data.userId, parsed.data.pin, now);
      if (!identity.success) return identity;
      return { success: true as const, data: await clockingStatus(tx, parsed.data.userId, now) };
    });
  } catch (error) {
    console.error("Tablette, identification :", error);
    return UNEXPECTED;
  }
}

/** Commence ou termine un service. Le code est revérifié : l'écran seul ne prouve rien. */
export async function kioskClock(input: {
  userId: string; pin: string; action: "START" | "END"; reason?: string;
}): Promise<{ success: true; data: { time: Date; needsReview: boolean } } | Failure> {
  const parsed = KioskClockSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Saisie incomplète." };
  const { userId, pin, action, reason } = parsed.data;
  const device = await getKioskDevice();
  if (!device) return UNKNOWN_DEVICE;
  refreshViews();
  try {
    const now = new Date();
    return await prisma.$transaction(async (tx) => {
      const identity = await verifyPin(tx, userId, pin, now);
      if (!identity.success) return identity;
      const result = action === "START"
        ? await startService(tx, userId, device.id, now)
        : await endService(tx, userId, device.id, now, reason || undefined);
      if (!result.success) return result;
      return {
        success: true as const,
        data: { time: now, needsReview: action === "START" ? !result.data.shiftId : result.data.qualification !== "CONFORME" },
      };
    });
  } catch (error) {
    console.error("Tablette, pointage :", error);
    return UNEXPECTED;
  }
}

/**
 * Transforme l'appareil courant en tablette de pointage, puis ferme la session de l'administrateur :
 * la tablette reste en libre accès et ne doit donner accès à aucun compte.
 */
export async function activateKiosk(formData: FormData): Promise<void> {
  const admin = await requireUserWithRoles(["SUPER_ADMIN"]);
  const name = KioskNameSchema.parse(formData.get("name"));
  const { token } = await prisma.$transaction(async (tx) => {
    const created = await registerKiosk(tx, name, admin.id);
    await tx.auditLog.create({
      data: { action: "KIOSK_ACTIVATED", tableName: "KioskDevice", recordId: created.device.id, userId: admin.id, payloadNew: { name } },
    });
    return created;
  });
  await setKioskCookie(token);
  await closeSession();
  redirect("/pointage");
}

export async function revokeKiosk(id: string): Promise<{ success: true } | Failure> {
  const admin = await requireUserWithRoles(["SUPER_ADMIN"]);
  id = IdSchema.parse(id);
  refreshViews();
  await prisma.$transaction([
    prisma.kioskDevice.update({ where: { id }, data: { revokedAt: new Date() } }),
    prisma.auditLog.create({ data: { action: "KIOSK_REVOKED", tableName: "KioskDevice", recordId: id, userId: admin.id } }),
  ]);
  return { success: true };
}
