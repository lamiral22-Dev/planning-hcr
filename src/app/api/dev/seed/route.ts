import { NextResponse } from "next/server";
import { isDemoModeEnabled } from "@/lib/demo-mode";
import { prisma } from "@/lib/prisma";
import { loadDemoData } from "../../../../../prisma/demo-data";

/** POST uniquement : un simple lien, un robot ou un préchargement ne doit jamais effacer la base. */
export async function POST(request: Request) {
  if (!isDemoModeEnabled()) {
    return NextResponse.json({ error: "Forbidden: Demo mode is disabled" }, { status: 403 });
  }
  try {
    await loadDemoData(prisma);
    return NextResponse.redirect(new URL("/login?demo=ok", request.url), 303);
  } catch (error) {
    console.error("Échec du chargement des données de démonstration :", error);
    return NextResponse.redirect(new URL("/login?demo=erreur", request.url), 303);
  }
}
