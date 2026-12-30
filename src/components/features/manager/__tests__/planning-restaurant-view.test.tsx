import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as planning from "@/actions/restaurant-planning-actions";
import { PlanningRestaurantView } from "../planning/planning-restaurant-view";

const { router } = vi.hoisted(() => ({ router: { push: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/actions/restaurant-planning-actions", () => ({
  assignRestaurantSlot: vi.fn(), archiveRestaurantSlot: vi.fn(), duplicateRestaurantWeek: vi.fn(),
  saveRestaurantSlot: vi.fn(), toggleRestaurantClosure: vi.fn(),
}));
vi.mock("@/actions/shift-actions", () => ({ deleteShift: vi.fn(), publishQuinzaine: vi.fn(), updateShift: vi.fn() }));

const person = (id: string, name: string, contractWeeklyHours: number) => ({ id, name, contractWeeklyHours, cpTakenDays: 0, cpRemainingDays: 10 });
const shift = (id: string, userId: string, status = "PUBLIE") => ({
  id, userId, status, slotId: "salle", startTime: "2027-02-02T10:00:00.000Z", endTime: "2027-02-02T14:00:00.000Z",
  isLateModification: false, acknowledgedAt: null, pendingReplacements: [],
});
const props = {
  weekStart: "2027-02-01",
  employees: [person("a", "Thomas Rousseau", 35), person("b", "Léa Morin", 4), person("c", "Noé Garnier", 15)],
  slots: [{ id: "salle", name: "Salle midi", startTime: "11:00", endTime: "15:00", closedDays: [1, 3, 4, 5, 6, 7], requiredCount: 3 }],
  shifts: [shift("s1", "a"), shift("s2", "b", "BROUILLON")],
  closures: [],
};
const grid = () => within(screen.getAllByRole("table")[0]);

describe("PlanningRestaurantView", () => {
  beforeEach(() => vi.clearAllMocks());

  it("montre toutes les personnes d'un poste et la place qui manque", () => {
    render(<PlanningRestaurantView {...props} />);
    expect(grid().getByText("Thomas Rousseau")).toBeDefined();
    expect(grid().getByText("Léa Morin")).toBeDefined();
    expect(grid().getByText("2/3 prévus")).toBeDefined();
    expect(screen.getByText("1 place à pourvoir")).toBeDefined();
    expect(screen.getByRole("button", { name: "Publier la semaine (1)" })).toBeDefined();
  });

  it("compare les heures prévues au contrat", () => {
    render(<PlanningRestaurantView {...props} />);
    const recap = within(screen.getAllByRole("table")[1]);
    expect(within(recap.getByText("Thomas Rousseau").closest("tr")!).getByText("− 31 h")).toBeDefined();
    expect(within(recap.getByText("Léa Morin").closest("tr")!).getByText("Au contrat")).toBeDefined();
  });

  it("ajoute une personne depuis la case, sans proposer celles déjà prévues", async () => {
    vi.mocked(planning.assignRestaurantSlot).mockResolvedValue({ success: true, data: { id: "s3" } as never });
    render(<PlanningRestaurantView {...props} />);
    fireEvent.click(grid().getByRole("button", { name: "Ajouter quelqu'un : Salle midi le 02/02" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByText("Thomas Rousseau")).toBeNull();
    fireEvent.click(dialog.getByText("Noé Garnier"));
    await waitFor(() => expect(planning.assignRestaurantSlot).toHaveBeenCalledWith(
      expect.objectContaining({ slotId: "salle", userId: "c", date: "2027-02-02", replaceShiftId: undefined })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("remplace une personne précise et garde la fenêtre ouverte en cas de refus", async () => {
    vi.mocked(planning.assignRestaurantSlot).mockResolvedValue({ success: false, error: "Repos insuffisant" });
    render(<PlanningRestaurantView {...props} />);
    fireEvent.click(grid().getByText("Léa Morin"));
    fireEvent.change(screen.getByLabelText(/Remplacer par/), { target: { value: "c" } });
    fireEvent.click(screen.getByRole("button", { name: "Remplacer Léa Morin" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Repos insuffisant"));
    expect(planning.assignRestaurantSlot).toHaveBeenCalledWith(expect.objectContaining({ userId: "c", replaceShiftId: "s2" }));
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("ne ferme jamais un poste d'un simple toucher", () => {
    render(<PlanningRestaurantView {...props} shifts={[]} />);
    fireEvent.click(grid().getByRole("button", { name: "Ajouter quelqu'un : Salle midi le 02/02" }));
    expect(planning.toggleRestaurantClosure).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Fermer ce poste ce jour-là" })).toBeDefined();
  });
});
