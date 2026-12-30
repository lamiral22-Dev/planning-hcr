/**
 * Crée un compte administrateur (SUPER_ADMIN), ou réinitialise son mot de passe s'il existe déjà.
 * Usage : ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_FIRST_NAME=... ADMIN_LAST_NAME=... npm run admin:create
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "crypto";

const prisma = new PrismaClient();

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const firstName = process.env.ADMIN_FIRST_NAME?.trim();
  const lastName = process.env.ADMIN_LAST_NAME?.trim();
  if (!email || !password || password.length < 8 || !firstName || !lastName) {
    throw new Error("ADMIN_EMAIL, ADMIN_PASSWORD (8 caractères minimum), ADMIN_FIRST_NAME et ADMIN_LAST_NAME sont requis.");
  }

  // Même format que src/lib/password.ts
  const salt = randomBytes(16).toString("hex");
  const passwordHash = `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
  const matricule = process.env.ADMIN_MATRICULE?.trim() || `ADM-${randomBytes(3).toString("hex").toUpperCase()}`;

  const user = await prisma.user.upsert({
    where: { email },
    update: { passwordHash, role: "SUPER_ADMIN", isActive: true },
    create: { email, passwordHash, firstName, lastName, matricule, role: "SUPER_ADMIN" },
  });
  await prisma.auditLog.create({
    data: { action: "ADMIN_ACCOUNT_SET", tableName: "User", recordId: user.id, payloadNew: { email, role: "SUPER_ADMIN" } },
  });
  console.log(`Compte administrateur prêt : ${email}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
