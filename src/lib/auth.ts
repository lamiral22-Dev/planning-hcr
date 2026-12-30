import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import type { Role } from "@prisma/client";

export interface SessionUser {
  id: string;
  email: string;
  role: Role;
  firstName: string;
  lastName: string;
}

function sessionSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.SESSION_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") {
    return "planning-hcr-local-session-secret";
  }
  throw new Error("AUTH_SECRET ou SESSION_SECRET est requis pour les sessions.");
}

const SESSION_COOKIE = "session_user_id";
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * La signature couvre l'identifiant, l'expiration et le hash du mot de passe :
 * changer le mot de passe invalide donc immédiatement toutes les sessions ouvertes.
 */
function sessionSignature(userId: string, expiresAt: number, passwordHash: string): Buffer {
  return createHmac("sha256", sessionSecret()).update(`${userId}.${expiresAt}.${passwordHash}`).digest();
}

export function signSession(userId: string, passwordHash: string, now: number = Date.now()): string {
  const expiresAt = now + SESSION_DURATION_MS;
  return `${userId}.${expiresAt}.${sessionSignature(userId, expiresAt, passwordHash).toString("hex")}`;
}

function parseSession(value: string): { userId: string; expiresAt: number; signature: string } | null {
  const match = /^(.+)\.(\d{1,16})\.([0-9a-f]{64})$/.exec(value);
  return match ? { userId: match[1], expiresAt: Number(match[2]), signature: match[3] } : null;
}

export function verifySession(value: string, passwordHash: string, now: number = Date.now()): string | null {
  const session = parseSession(value);
  if (!session || session.expiresAt <= now) return null;
  const expected = sessionSignature(session.userId, session.expiresAt, passwordHash);
  return timingSafeEqual(Buffer.from(session.signature, "hex"), expected) ? session.userId : null;
}

export async function openSession(user: { id: string; passwordHash: string }): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, signSession(user.id, user.passwordHash), {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_DURATION_MS / 1000,
  });
}

export async function closeSession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}

/**
 * Helper d'authentification côté serveur.
 * Retourne l'utilisateur de la session, ou null si elle est absente, expirée, falsifiée,
 * antérieure à un changement de mot de passe ou liée à un compte désactivé.
 */
export async function getCurrentUser(): Promise<SessionUser | null> {
  let value: string | undefined;
  try {
    const cookieStore = await cookies();
    value = cookieStore.get(SESSION_COOKIE)?.value;
  } catch {
    return null;
  }

  const session = value ? parseSession(value) : null;
  if (!value || !session || session.expiresAt <= Date.now()) return null;

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true, email: true, role: true, firstName: true, lastName: true, isActive: true, passwordHash: true },
  });
  if (!user?.isActive || !verifySession(value, user.passwordHash)) return null;

  return { id: user.id, email: user.email, role: user.role, firstName: user.firstName, lastName: user.lastName };
}

/**
 * Assure qu'un utilisateur est authentifié et possède l'un des rôles requis
 */
export async function requireUserWithRoles(
  allowedRoles: Role[]
): Promise<SessionUser> {
  const user = await getCurrentUser();

  if (!user) {
    throw new Error("UNAUTHORIZED: Utilisateur non authentifié");
  }

  if (!allowedRoles.includes(user.role)) {
    throw new Error("FORBIDDEN: Privilèges insuffisants");
  }

  return user;
}
