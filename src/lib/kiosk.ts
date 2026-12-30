import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import type { Prisma } from "@prisma/client";
import { verifyPassword } from "@/lib/password";
import { prisma } from "@/lib/prisma";
import { formatAppTime } from "@/lib/time-utils";

const KIOSK_COOKIE = "kiosk_device";
/** Durée maximale acceptée par les navigateurs. Passé ce délai, un administrateur réactive la tablette. */
const KIOSK_COOKIE_SECONDS = 400 * 24 * 60 * 60;
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_MINUTES = 10;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Enregistre l'appareil courant comme tablette de pointage. */
export async function registerKiosk(tx: Prisma.TransactionClient, name: string, createdById: string) {
  const token = randomBytes(32).toString("hex");
  const device = await tx.kioskDevice.create({ data: { name, createdById, tokenHash: hashToken(token) } });
  return { device, token };
}

export async function setKioskCookie(token: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(KIOSK_COOKIE, token, {
    path: "/", httpOnly: true, sameSite: "strict",
    secure: process.env.NODE_ENV === "production", maxAge: KIOSK_COOKIE_SECONDS,
  });
}

/** Tablette autorisée correspondant à l'appareil courant, ou null si elle est inconnue ou retirée. */
export async function getKioskDevice(): Promise<{ id: string; name: string } | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(KIOSK_COOKIE)?.value;
  if (!token) return null;
  const device = await prisma.kioskDevice.findUnique({ where: { tokenHash: hashToken(token) } });
  return device && !device.revokedAt ? { id: device.id, name: device.name } : null;
}

/**
 * Vérifie le code d'une personne, dont la ligne est verrouillée pour que des essais simultanés soient
 * tous comptés. Après cinq erreurs, le code est bloqué dix minutes.
 */
export async function verifyPin(
  tx: Prisma.TransactionClient, userId: string, pin: string, now: Date,
): Promise<{ success: true; firstName: string } | { success: false; error: string; code: string }> {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  const user = await tx.user.findUnique({ where: { id: userId } });
  if (!user?.isActive || !user.pinHash) {
    return { success: false, error: "Ce compte ne peut pas pointer ici. Voyez avec un administrateur.", code: "NO_PIN" };
  }
  if (user.pinLockedUntil && user.pinLockedUntil > now) {
    return {
      success: false, code: "PIN_LOCKED",
      error: `Trop d'essais. Réessayez à ${formatAppTime(new Date(user.pinLockedUntil.getTime() + 59_999))} ou demandez un nouveau code à un administrateur.`,
    };
  }
  if (!verifyPassword(pin, user.pinHash)) {
    const attempts = user.pinFailedAttempts + 1;
    const locked = attempts >= PIN_MAX_ATTEMPTS;
    await tx.user.update({
      where: { id: userId },
      data: {
        pinFailedAttempts: locked ? 0 : attempts,
        pinLockedUntil: locked ? new Date(now.getTime() + PIN_LOCK_MINUTES * 60_000) : null,
      },
    });
    if (locked) {
      await tx.auditLog.create({ data: { action: "PIN_LOCKED", tableName: "User", recordId: userId, timestamp: now } });
    }
    const left = PIN_MAX_ATTEMPTS - attempts;
    return {
      success: false, code: locked ? "PIN_LOCKED" : "WRONG_PIN",
      error: locked
        ? `Trop d'essais : ce code est bloqué ${PIN_LOCK_MINUTES} minutes.`
        : `Code incorrect. Encore ${left} essai${left > 1 ? "s" : ""}.`,
    };
  }
  if (user.pinFailedAttempts > 0 || user.pinLockedUntil) {
    await tx.user.update({ where: { id: userId }, data: { pinFailedAttempts: 0, pinLockedUntil: null } });
  }
  return { success: true, firstName: user.firstName };
}
