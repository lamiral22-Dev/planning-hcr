/**
 * Étapes propres à Vercel, avant la construction du site : mise à jour de la structure de la base,
 * puis, sur les versions de test uniquement, jeu de démonstration si la base est vide.
 */
import { execSync } from "child_process";
import { PrismaClient } from "@prisma/client";
import { databaseUrl } from "../src/lib/database-url";
import { loadDemoData } from "./demo-data";

async function main() {
  const url = databaseUrl();
  if (!process.env.VERCEL_ENV || !url) throw new Error("À lancer sur Vercel, avec une base configurée.");
  const { hostname, searchParams } = new URL(url);
  // L'identifiant de la base reste masqué ; seule sa région est utile dans le journal.
  console.log(`Base : ${hostname.split(".").slice(1).join(".")}, schéma ${searchParams.get("schema")}`);
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });

  if (process.env.VERCEL_ENV === "production") return;
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    if ((await prisma.user.count()) === 0) {
      await loadDemoData(prisma);
      console.log("Jeu de démonstration chargé.");
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
