import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/password";

describe("mots de passe", () => {
  it("accepte le bon mot de passe et refuse les autres", () => {
    const hash = hashPassword("mot:de:passe");
    expect(hash).not.toContain("mot:de:passe");
    expect(verifyPassword("mot:de:passe", hash)).toBe(true);
    expect(verifyPassword("autre", hash)).toBe(false);
  });

  it("refuse toute valeur enregistrée en clair", () => {
    expect(verifyPassword("hash_secret1", "hash_secret1")).toBe(false);
    expect(verifyPassword("hash_default_SAL-009", "hash_default_SAL-009")).toBe(false);
    expect(verifyPassword("", "")).toBe(false);
  });
});
