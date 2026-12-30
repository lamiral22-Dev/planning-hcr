import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ExportsView } from "../exports/exports-view";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

describe("ExportsView", () => {
  it("affiche les totaux synthétiques d'heures et d'absences", () => {
    render(
      <ExportsView
        month={1}
        year={2027}
        pendingCount={0}
        summary={{
          totalHours: 1248.5,
          totalAbsences: 3,
          totalEmployees: 12,
        }}
      />
    );

    expect(screen.getByText("1248.50 h")).toBeDefined();
    expect(screen.getByText("3")).toBeDefined();
    expect(screen.getByText("12")).toBeDefined();
    expect(screen.getByText(/Export Paie Conforme HCR/i)).toBeDefined();
  });

  it("exporte le mois affiché et recharge l'aperçu quand on change de mois", () => {
    render(<ExportsView month={1} year={2027} pendingCount={0} summary={{ totalHours: 100, totalAbsences: 0, totalEmployees: 2 }} />);
    expect(screen.getByRole("link", { name: /Télécharger le CSV/i }).getAttribute("href")).toBe("/api/manager/export-paie?month=1&year=2027");
    fireEvent.click(screen.getByRole("button", { name: /Mois précédent/i }));
    expect(router.push).toHaveBeenCalledWith("/manager/paie?month=12&year=2026");
  });

  it("prévient que l'export est incomplet tant qu'il reste des pointages à arbitrer", () => {
    render(<ExportsView month={1} year={2027} pendingCount={3} summary={{ totalHours: 0, totalAbsences: 0, totalEmployees: 0 }} />);
    expect(screen.getByText(/3 pointages de ce mois restent à arbitrer/)).toBeDefined();
  });
});
