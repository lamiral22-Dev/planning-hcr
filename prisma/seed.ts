import { PrismaClient } from "@prisma/client";
import { loadDemoData } from "./demo-data";

const prisma = new PrismaClient();

async function main() {
  if (process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error("Ce script efface toute la base. Relancez-le avec ALLOW_DEMO_SEED=true sur une base de test uniquement.");
  }
  await loadDemoData(prisma);
  console.log("Données de démonstration chargées.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
