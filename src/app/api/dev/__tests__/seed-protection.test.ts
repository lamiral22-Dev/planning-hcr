import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as seedRoute from "../seed/route";
import { quickLoginByEmail } from "@/actions/auth-actions";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

describe("Protection des endpoints & fonctions Démo", () => {
  const originalEnv = process.env.ENABLE_DEMO_MODE;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env.ENABLE_DEMO_MODE = originalEnv;
  });

  describe("POST /api/dev/seed", () => {
    it("retourne 403 Forbidden si ENABLE_DEMO_MODE n'est pas activé", async () => {
      delete process.env.ENABLE_DEMO_MODE;

      const response = await seedRoute.POST(new Request("http://localhost/api/dev/seed", { method: "POST" }));
      expect(response.status).toBe(403);

      const body = await response.json();
      expect(body.error).toContain("Forbidden: Demo mode is disabled");
    });

    it("retourne 403 Forbidden si ENABLE_DEMO_MODE est explicitement 'false'", async () => {
      process.env.ENABLE_DEMO_MODE = "false";

      const response = await seedRoute.POST(new Request("http://localhost/api/dev/seed", { method: "POST" }));
      expect(response.status).toBe(403);
    });
  });

  it("n'expose aucune réinitialisation par simple lien", () => {
    expect(seedRoute).not.toHaveProperty("GET");
  });

  it("reste désactivée en production même si ENABLE_DEMO_MODE vaut 'true'", async () => {
    vi.stubEnv("ENABLE_DEMO_MODE", "true");
    vi.stubEnv("VERCEL_ENV", "production");
    expect((await seedRoute.POST(new Request("http://localhost/api/dev/seed", { method: "POST" }))).status).toBe(403);
    await expect(quickLoginByEmail("thomas@resto.fr")).rejects.toThrow("FORBIDDEN");
    vi.unstubAllEnvs();
  });

  describe("quickLoginByEmail", () => {
    it("rejette immédiatement si ENABLE_DEMO_MODE n'est pas 'true'", async () => {
      process.env.ENABLE_DEMO_MODE = "false";

      await expect(quickLoginByEmail("thomas@resto.fr")).rejects.toThrow(
        "FORBIDDEN: La connexion rapide en 1 clic est désactivée"
      );
    });
  });
});
