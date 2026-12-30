/* eslint-disable @typescript-eslint/no-explicit-any */
import React from "react";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ClockWidget } from "../time-tracking/clock-widget";
import * as timeActions from "@/actions/time-actions";

vi.mock("@/actions/time-actions", () => ({ clockIn: vi.fn(), clockOut: vi.fn() }));

const shift = { startTime: new Date("2027-01-04T11:00:00Z"), endTime: new Date("2027-01-04T14:00:00Z") };
const activeEntry = { id: "te-1", clockInTime: new Date("2027-01-04T11:02:00Z"), plannedEnd: shift.endTime };

describe("ClockWidget", () => {
  beforeEach(() => vi.clearAllMocks());

  it("affiche le service à pointer à l'heure de Paris", () => {
    render(<ClockWidget shiftToClock={shift} />);
    expect(screen.getByText("12:00 - 15:00")).toBeDefined();
    expect(screen.getByRole("button", { name: "Commencer mon service" })).toBeDefined();
  });

  it("n'envoie aucune donnée au serveur et confirme la prise de poste", async () => {
    vi.mocked(timeActions.clockIn).mockResolvedValue({ success: true, data: {} as any });
    render(<ClockWidget shiftToClock={shift} />);
    fireEvent.click(screen.getByRole("button", { name: "Commencer mon service" }));
    expect(await screen.findByText("Début de service enregistré.")).toBeDefined();
    expect(timeActions.clockIn).toHaveBeenCalledWith();
  });

  it("termine directement un service conforme", async () => {
    vi.mocked(timeActions.clockOut).mockResolvedValue({ success: true, data: {} as any });
    render(<ClockWidget activeEntry={activeEntry} />);
    fireEvent.click(screen.getByRole("button", { name: "Terminer mon service" }));
    expect(await screen.findByText("Fin de service enregistrée.")).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("demande le motif avec la bonne fin prévue quand le serveur signale un écart", async () => {
    vi.mocked(timeActions.clockOut)
      .mockResolvedValueOnce({ success: false, code: "REASON_REQUIRED", error: "Motif obligatoire" })
      .mockResolvedValueOnce({ success: true, data: {} as any });
    render(<ClockWidget activeEntry={activeEntry} />);
    fireEvent.click(screen.getByRole("button", { name: "Terminer mon service" }));
    const field = await screen.findByRole("textbox");
    expect(screen.getAllByText("15:00").length).toBeGreaterThan(0);
    fireEvent.change(field, { target: { value: "Coup de feu" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirmer le pointage/ }));
    await waitFor(() => expect(timeActions.clockOut).toHaveBeenLastCalledWith({ timeEntryId: "te-1", discrepancyReason: "Coup de feu" }));
  });

  it("signale un oubli de fin de service avec sa date", () => {
    render(<ClockWidget forgottenClockIn={new Date("2026-11-24T17:58:00Z")} />);
    expect(screen.getByText(/Fin de service oubliée le mar\. 24 nov\. \(début à 18:58\)/)).toBeDefined();
  });
});
