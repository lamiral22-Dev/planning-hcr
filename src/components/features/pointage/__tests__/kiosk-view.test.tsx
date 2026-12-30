import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KioskView } from "../kiosk-view";
import { kioskClock, kioskIdentify } from "@/actions/kiosk-actions";

// Comme le vrai routeur, l'objet reste le même d'un rendu à l'autre.
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/actions/kiosk-actions", () => ({ kioskClock: vi.fn(), kioskIdentify: vi.fn() }));

const people = [
  { id: "a", name: "Lea M.", workingSince: null, todayShifts: ["11:00 - 15:00", "18:00 - 22:00"] },
  { id: "b", name: "Thomas R.", workingSince: "10:58", todayShifts: ["11:00 - 15:00"] },
];
const planned = { startTime: new Date("2027-01-04T10:00:00Z"), endTime: new Date("2027-01-04T14:00:00Z") };
const active = { clockInTime: planned.startTime, plannedEnd: planned.endTime };
const type = async (pin: string) => {
  for (const digit of pin) fireEvent.click(screen.getByRole("button", { name: digit }));
  await act(async () => {});
};
const press = async (name: string) => { fireEvent.click(screen.getByRole("button", { name })); await act(async () => {}); };

describe("KioskView", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it("montre qui travaille et les services du jour", () => {
    render(<KioskView people={people} />);
    expect(screen.getByText("11:00 - 15:00 et 18:00 - 22:00")).toBeDefined();
    expect(screen.getByText("En service depuis 10:58")).toBeDefined();
  });

  it("commence un service en trois gestes puis revient à l'accueil", async () => {
    vi.mocked(kioskIdentify).mockResolvedValue({ success: true, data: { active: null, shiftToClock: planned } });
    vi.mocked(kioskClock).mockResolvedValue({ success: true, data: { time: new Date("2027-01-04T09:58:00Z"), needsReview: false } });
    render(<KioskView people={people} />);
    fireEvent.click(screen.getByText("Lea M."));
    await type("2580");
    expect(kioskIdentify).toHaveBeenCalledWith({ userId: "a", pin: "2580" });
    await press("Commencer mon service");
    expect(kioskClock).toHaveBeenCalledWith({ userId: "a", pin: "2580", action: "START", reason: undefined });
    expect(screen.getByText("10:58")).toBeDefined();
    act(() => { vi.advanceTimersByTime(6_100); });
    expect(screen.getByText("Touchez votre prénom")).toBeDefined();
  });

  it("vide la saisie et affiche l'erreur après un mauvais code", async () => {
    vi.mocked(kioskIdentify).mockResolvedValue({ success: false, error: "Code incorrect. Encore 4 essais." });
    render(<KioskView people={people} />);
    fireEvent.click(screen.getByText("Lea M."));
    await type("1111");
    expect(screen.getByText("Code incorrect. Encore 4 essais.")).toBeDefined();
    expect(screen.getByLabelText("0 chiffre sur 4")).toBeDefined();
  });

  it("demande un motif quand le serveur signale un écart", async () => {
    vi.mocked(kioskIdentify).mockResolvedValue({ success: true, data: { active, shiftToClock: null } });
    vi.mocked(kioskClock)
      .mockResolvedValueOnce({ success: false, code: "REASON_REQUIRED", error: "" })
      .mockResolvedValueOnce({ success: true, data: { time: new Date(), needsReview: true } });
    render(<KioskView people={people} />);
    fireEvent.click(screen.getByText("Thomas R."));
    await type("1357");
    await press("Terminer mon service");
    expect((screen.getByRole("button", { name: "Terminer mon service" }) as HTMLButtonElement).disabled).toBe(true);
    await press("Coup de feu");
    await press("Terminer mon service");
    expect(kioskClock).toHaveBeenLastCalledWith({ userId: "b", pin: "1357", action: "END", reason: "Coup de feu" });
    expect(screen.getByText("Ces heures seront vérifiées par votre manager.")).toBeDefined();
  });

  it("dit clairement que rien n'est enregistré sans connexion", async () => {
    vi.mocked(kioskIdentify).mockResolvedValue({ success: true, data: { active: null, shiftToClock: planned } });
    vi.mocked(kioskClock).mockRejectedValue(new TypeError("Failed to fetch"));
    render(<KioskView people={people} />);
    fireEvent.click(screen.getByText("Lea M."));
    await type("2580");
    await press("Commencer mon service");
    expect(screen.getByText(/rien n'a été enregistré/)).toBeDefined();
  });

  it("oublie la personne identifiée après trente secondes d'inactivité", async () => {
    vi.mocked(kioskIdentify).mockResolvedValue({ success: true, data: { active: null, shiftToClock: planned } });
    render(<KioskView people={people} />);
    fireEvent.click(screen.getByText("Lea M."));
    await type("2580");
    act(() => { vi.advanceTimersByTime(29_000); });
    expect(screen.getByText("Bonjour Lea M.")).toBeDefined();
    act(() => { vi.advanceTimersByTime(1_500); });
    expect(screen.getByText("Touchez votre prénom")).toBeDefined();
  });
});
