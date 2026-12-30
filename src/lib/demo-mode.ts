/**
 * Mode démonstration : comptes en un clic et réinitialisation des données de test.
 * Il n'est jamais disponible sur la production Vercel, même si ENABLE_DEMO_MODE y est resté à "true".
 */
export function isDemoModeEnabled(): boolean {
  return process.env.ENABLE_DEMO_MODE === "true" && process.env.VERCEL_ENV !== "production";
}
