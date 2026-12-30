import { describe, it, expect, vi, beforeEach } from "vitest";
import type { User } from "@prisma/client";
import { changeOwnPassword, loginWithCredentials } from "../auth-actions";
import * as auth from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import * as passwordModule from "@/lib/password";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    set: vi.fn(),
    delete: vi.fn(),
  }),
}));

describe("loginWithCredentials", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("retourne { success: false } si l'email ou le format est invalide", async () => {
    const fd = new FormData();
    fd.append("email", "email-invalide");
    fd.append("password", "secret");

    const result = await loginWithCredentials(fd);
    expect(result.success).toBe(false);
    expect(result.error).toBe("Identifiants incorrects ou compte inactif.");
  });

  it("retourne { success: false } si l'utilisateur n'existe pas en base", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);

    const fd = new FormData();
    fd.append("email", "inexistant@resto.fr");
    fd.append("password", "secret");

    const result = await loginWithCredentials(fd);
    expect(result.success).toBe(false);
    expect(result.error).toBe("Identifiants incorrects ou compte inactif.");
  });

  it("retourne { success: false } si l'utilisateur est inactif", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: "u-1",
      email: "inactif@resto.fr",
      isActive: false,
      passwordHash: "hash123",
      role: "SALARIE",
    } as unknown as User);

    const fd = new FormData();
    fd.append("email", "inactif@resto.fr");
    fd.append("password", "secret");

    const result = await loginWithCredentials(fd);
    expect(result.success).toBe(false);
    expect(result.error).toBe("Identifiants incorrects ou compte inactif.");
  });

  it("retourne { success: false } si passwordHash est nul ou vide", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: "u-1",
      email: "nohash@resto.fr",
      isActive: true,
      passwordHash: "",
      role: "SALARIE",
    } as unknown as User);

    const fd = new FormData();
    fd.append("email", "nohash@resto.fr");
    fd.append("password", "secret");

    const result = await loginWithCredentials(fd);
    expect(result.success).toBe(false);
    expect(result.error).toBe("Identifiants incorrects ou compte inactif.");
  });

  it("retourne { success: false } si le mot de passe ne correspond pas", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: "u-1",
      email: "valid@resto.fr",
      isActive: true,
      passwordHash: "validhash",
      role: "SALARIE",
    } as unknown as User);

    vi.spyOn(passwordModule, "verifyPassword").mockReturnValueOnce(false);

    const fd = new FormData();
    fd.append("email", "valid@resto.fr");
    fd.append("password", "badpass");

    const result = await loginWithCredentials(fd);
    expect(result.success).toBe(false);
    expect(result.error).toBe("Identifiants incorrects ou compte inactif.");
  });

  it("retourne { success: true, redirectTo: ... } si les identifiants sont valides", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: "u-1",
      email: "valid@resto.fr",
      isActive: true,
      passwordHash: "validhash",
      role: "MANAGER",
    } as unknown as User);

    vi.spyOn(passwordModule, "verifyPassword").mockReturnValueOnce(true);

    const fd = new FormData();
    fd.append("email", "valid@resto.fr");
    fd.append("password", "correctpass");

    const result = await loginWithCredentials(fd);
    expect(result.success).toBe(true);
    expect(result.redirectTo).toBe("/manager/planning");
  });
});

describe("changeOwnPassword", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(auth, "getCurrentUser").mockResolvedValue({ id: "u-1", email: "a@resto.fr", role: "SALARIE", firstName: "A", lastName: "B" });
    vi.spyOn(auth, "openSession").mockResolvedValue();
    vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({ id: "u-1", passwordHash: passwordModule.hashPassword("provisoire") } as unknown as User);
  });

  it("vérifie le mot de passe actuel et la longueur du nouveau", async () => {
    expect(await changeOwnPassword({ currentPassword: "faux", newPassword: "nouveau-mdp" })).toMatchObject({ success: false });
    expect(await changeOwnPassword({ currentPassword: "provisoire", newPassword: "court" })).toMatchObject({ success: false });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("enregistre un vrai hachage et rouvre la session", async () => {
    expect(await changeOwnPassword({ currentPassword: "provisoire", newPassword: "nouveau-mdp" })).toEqual({ success: true });
    const { data } = vi.mocked(prisma.user.update).mock.calls[0][0];
    expect(passwordModule.verifyPassword("nouveau-mdp", data.passwordHash as string)).toBe(true);
    expect(auth.openSession).toHaveBeenCalledWith({ id: "u-1", passwordHash: data.passwordHash });
  });
});
