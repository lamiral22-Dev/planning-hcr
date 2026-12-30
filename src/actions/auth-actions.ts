"use server";

import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { isDemoModeEnabled } from "@/lib/demo-mode";
import { hashPassword, verifyPassword } from "@/lib/password";
import { ChangePasswordSchema, NewPinSchema, CredentialsSchema, EmailSchema } from "@/schemas/validations";
import { closeSession, getCurrentUser, openSession } from "@/lib/auth";

export async function quickLoginByEmail(email: string) {
  if (!isDemoModeEnabled()) {
    throw new Error("FORBIDDEN: La connexion rapide en 1 clic est désactivée en environnement de production.");
  }

  const validatedEmail = EmailSchema.parse(email);
  const user = await prisma.user.findUnique({
    where: { email: validatedEmail },
  });

  if (!user || !user.isActive) {
    throw new Error(`Utilisateur ${email} introuvable ou inactif.`);
  }

  await openSession(user);

  if (user.role === "MANAGER" || user.role === "SUPER_ADMIN") {
    redirect("/manager/planning");
  } else {
    redirect("/salarie/planning");
  }
}

export async function loginWithCredentials(
  formData: FormData
): Promise<{ success: boolean; error?: string; redirectTo?: string }> {
  const emailRaw = formData.get("email");
  const passwordRaw = formData.get("password");

  const validation = CredentialsSchema.safeParse({
    email: typeof emailRaw === "string" ? emailRaw.trim() : "",
    password: typeof passwordRaw === "string" ? passwordRaw : "",
  });

  if (!validation.success) {
    return {
      success: false,
      error: "Identifiants incorrects ou compte inactif.",
    };
  }

  const { email, password } = validation.data;

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user || !user.isActive || !user.passwordHash) {
    return {
      success: false,
      error: "Identifiants incorrects ou compte inactif.",
    };
  }

  const isMatch = verifyPassword(password, user.passwordHash);
  if (!isMatch) {
    return {
      success: false,
      error: "Identifiants incorrects ou compte inactif.",
    };
  }

  await openSession(user);

  const redirectTo =
    user.role === "MANAGER" || user.role === "SUPER_ADMIN"
      ? "/manager/planning"
      : "/salarie/planning";

  return {
    success: true,
    redirectTo,
  };
}

export async function logout() {
  await closeSession();
  redirect("/login");
}

/**
 * Changement de son propre mot de passe. Toutes les autres sessions ouvertes sont fermées.
 */
export async function changeOwnPassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ success: boolean; error?: string }> {
  const sessionUser = await getCurrentUser();
  if (!sessionUser) return { success: false, error: "Votre session a expiré. Reconnectez-vous." };

  const validation = ChangePasswordSchema.safeParse(input);
  if (!validation.success) return { success: false, error: validation.error.issues[0].message };

  const user = await prisma.user.findUniqueOrThrow({ where: { id: sessionUser.id } });
  if (!verifyPassword(validation.data.currentPassword, user.passwordHash)) {
    return { success: false, error: "Le mot de passe actuel est incorrect." };
  }

  const passwordHash = hashPassword(validation.data.newPassword);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
    prisma.auditLog.create({
      data: { action: "PASSWORD_CHANGED", tableName: "User", recordId: user.id, userId: user.id },
    }),
  ]);
  await openSession({ id: user.id, passwordHash });
  return { success: true };
}

/** Choix de son propre code pour la tablette de pointage. */
export async function changeOwnPin(pin: string): Promise<{ success: boolean; error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Votre session a expiré. Reconnectez-vous." };
  const validation = NewPinSchema.safeParse(pin);
  if (!validation.success) return { success: false, error: validation.error.issues[0].message };

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { pinHash: hashPassword(validation.data), pinFailedAttempts: 0, pinLockedUntil: null },
    }),
    prisma.auditLog.create({ data: { action: "PIN_CHANGED", tableName: "User", recordId: user.id, userId: user.id } }),
  ]);
  return { success: true };
}
