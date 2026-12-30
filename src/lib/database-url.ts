type Env = Record<string, string | undefined>;

/**
 * Adresse de la base. Sur Vercel, les deux environnements partagent la même base PostgreSQL : chacun
 * travaille dans son propre schéma, pour que les données de test ne se mélangent jamais aux vraies.
 * La connexion directe est préférée, car le choix du schéma n'est pas garanti à travers le pooler.
 */
export function databaseUrl(env: Env = process.env): string | undefined {
  if (!env.VERCEL_ENV || !env.DATABASE_URL) return env.DATABASE_URL;
  const url = new URL(env.DATABASE_URL_UNPOOLED || env.DATABASE_URL);
  url.searchParams.set("schema", env.VERCEL_ENV === "production" ? "planning" : "planning_test");
  if (!url.searchParams.has("connection_limit")) url.searchParams.set("connection_limit", "3");
  return url.toString();
}
