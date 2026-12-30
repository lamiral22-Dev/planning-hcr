import { describe, expect, it } from "vitest";
import { databaseUrl } from "../database-url";

const pooled = "postgresql://u:p@base-pooler.exemple.fr/db?sslmode=require";
const direct = "postgresql://u:p@base.exemple.fr/db?sslmode=require";

describe("databaseUrl", () => {
  it("laisse l'adresse intacte hors de Vercel", () => {
    expect(databaseUrl({ DATABASE_URL: pooled })).toBe(pooled);
    expect(databaseUrl({ VERCEL_ENV: "preview" })).toBeUndefined();
  });

  it("ne partage jamais les données entre une version de test et la production", () => {
    const schema = (VERCEL_ENV: string) =>
      new URL(databaseUrl({ VERCEL_ENV, DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: direct })!).searchParams.get("schema");
    expect(schema("production")).toBe("planning");
    expect(schema("preview")).toBe("planning_test");
    expect(schema("development")).toBe("planning_test");
  });

  it("passe par la connexion directe et garde ses paramètres", () => {
    const url = new URL(databaseUrl({ VERCEL_ENV: "preview", DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: direct })!);
    expect(url.hostname).toBe("base.exemple.fr");
    expect(url.searchParams.get("sslmode")).toBe("require");
  });
});
