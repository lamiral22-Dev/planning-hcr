import { describe, expect, it, vi } from "vitest";
import { format, startOfWeek } from "date-fns";
import { render, screen } from "@testing-library/react";
import { PlanningQuinzaineView } from "../planning/planning-quinzaine-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const periodStart = format(startOfWeek(new Date(), { weekStartsOn: 1 }), "yyyy-MM-dd");
const employees = [
  { id: "emp-1", name: "Jean Dupont", role: "Cuisinier" },
  { id: "emp-2", name: "Sophie Martin", role: "Serveuse" },
];

describe("PlanningQuinzaineView", () => {
  it("affiche un état vide clair si aucun salarié n'est présent", () => {
    render(<PlanningQuinzaineView periodStart={periodStart} employees={[]} shifts={[]} />);
    expect(screen.getByText(/Aucun salarié enregistré dans l'établissement/i)).toBeDefined();
  });

  it("affiche les salariés et leurs services, sans commande de modification", () => {
    render(<PlanningQuinzaineView periodStart={periodStart} employees={employees} shifts={[{
      id: "shift-1", userId: "emp-1", status: "PUBLIE",
      startTime: new Date().toISOString(), endTime: new Date(Date.now() + 4 * 3_600_000).toISOString(),
    }]} />);
    expect(screen.getByText("Jean Dupont")).toBeDefined();
    expect(screen.getByText("Sophie Martin")).toBeDefined();
    expect(screen.getByText("Publié")).toBeDefined();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "← Quinzaine précédente", "Quinzaine suivante →", "Imprimer / PDF",
    ]);
  });
});
