import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCurrentUser, signSession, verifySession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const session = vi.hoisted(() => ({ value: undefined as string | undefined }));

vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: vi.fn() } } }));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => session.value ? { value: session.value } : undefined })),
}));

const DAY = 24 * 60 * 60 * 1000;
const dbUser = {
  id: "user-123", email: "user@example.com", role: "SALARIE", firstName: "User", lastName: "Example",
  isActive: true, passwordHash: "salt:key",
};

describe("sessions", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", "test-secret");
    session.value = undefined;
    vi.clearAllMocks();
    vi.mocked(prisma.user.findUnique).mockResolvedValue(dbUser as never);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("signe et vérifie une session", () => {
    expect(verifySession(signSession("user-123", "salt:key"), "salt:key")).toBe("user-123");
  });

  it("refuse une session modifiée, non signée ou au format précédent", () => {
    const value = signSession("user-123", "salt:key");
    expect(verifySession(`${value}x`, "salt:key")).toBeNull();
    expect(verifySession(value.replace("user-123", "user-124"), "salt:key")).toBeNull();
    expect(verifySession("user-123", "salt:key")).toBeNull();
    expect(verifySession(`user-123.${"a".repeat(64)}`, "salt:key")).toBeNull();
  });

  it("expire après sept jours", () => {
    const now = Date.now();
    const value = signSession("user-123", "salt:key", now);
    expect(verifySession(value, "salt:key", now + 6 * DAY)).toBe("user-123");
    expect(verifySession(value, "salt:key", now + 7 * DAY)).toBeNull();
  });

  it("n'interroge pas la base pour un cookie expiré ou illisible", async () => {
    session.value = signSession("user-123", "salt:key", Date.now() - 8 * DAY);
    await expect(getCurrentUser()).resolves.toBeNull();
    session.value = "n'importe quoi";
    await expect(getCurrentUser()).resolves.toBeNull();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it("retourne l'utilisateur sans exposer le hash du mot de passe", async () => {
    session.value = signSession("user-123", "salt:key");
    const user = await getCurrentUser();
    expect(user).toMatchObject({ id: "user-123", role: "SALARIE" });
    expect(user).not.toHaveProperty("passwordHash");
  });

  it("coupe l'accès d'un compte désactivé, même avec une session valide", async () => {
    session.value = signSession("user-123", "salt:key");
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ ...dbUser, isActive: false } as never);
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it("ferme les sessions ouvertes quand le mot de passe change", async () => {
    session.value = signSession("user-123", "salt:key");
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ ...dbUser, passwordHash: "autre:hash" } as never);
    await expect(getCurrentUser()).resolves.toBeNull();
  });
});
