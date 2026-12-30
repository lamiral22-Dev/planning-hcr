/* eslint-disable @typescript-eslint/no-explicit-any */
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TasksView } from "../arbitrage/tasks-view";
import * as timeActions from "@/actions/time-actions";
import * as swapActions from "@/actions/swap-actions";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

vi.mock("@/actions/time-actions", () => ({
  arbitrateTimeEntry: vi.fn(),
  recordOperationalStatus: vi.fn(),
}));

vi.mock("@/actions/swap-actions", () => ({
  arbitrateShiftSwap: vi.fn(),
}));

describe("TasksView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const mockDiscrepancies = [
    {
      id: "entry-1",
      timeEntryId: "entry-1",
      shiftId: "shift-1",
      employeeName: "Thomas Blanc",
      date: "2025-06-02T09:00:00Z",
      plannedStart: "2025-06-02T09:00:00Z",
      plannedEnd: "2025-06-02T15:00:00Z",
      rawClockIn: "2025-06-02T09:02:00Z",
      rawClockOut: "2025-06-02T16:18:00Z",
      roundedClockOut: "2025-06-02T16:15:00Z",
      employeeReason: "Fin de service tardive",
      currentQualification: "CONFORME" as any,
    },
  ];

  const noFollowUp = { drafts: [], openPlaces: [], waitingAgreements: [], unsigned: [], refusals: [] };

  const mockSwaps = [
    {
      id: "swap-1",
      shiftId: "shift-2",
      shiftDate: "2025-06-05T12:00:00Z",
      shiftTime: "12:00 - 20:00",
      requesterName: "Jean Dupont",
      targetUserName: "Sophie Martin",
      reason: "Rendez-vous médical",
    },
  ];

  it("affiche les pointages en écart avec le motif du salarié", () => {
    render(
      <TasksView
        discrepancies={mockDiscrepancies}
        swaps={mockSwaps}
        leaves={[]}
        followUp={noFollowUp}
      />
    );

    expect(screen.getByText(/Thomas Blanc/)).toBeDefined();
    expect(screen.getByText(/Fin de service tardive/i)).toBeDefined();
    expect(screen.getByRole("button", { name: /Corriger/i })).toBeDefined();
  });

  it("exige un motif obligatoire pour valider la rectification managériale", async () => {
    render(
      <TasksView
        discrepancies={mockDiscrepancies}
        swaps={mockSwaps}
        leaves={[]}
        followUp={noFollowUp}
      />
    );

    // Clic Corriger
    const rectifyBtn = screen.getByRole("button", { name: /Corriger/i });
    fireEvent.click(rectifyBtn);

    // Clic Enregistrer sans motif
    const saveBtn = screen.getByRole("button", { name: /Enregistrer/i });
    fireEvent.click(saveBtn);

    expect(screen.getByText(/Indiquez le motif de la correction/i)).toBeDefined();
    expect(timeActions.arbitrateTimeEntry).not.toHaveBeenCalled();

    // Saisie du motif
    const motifInput = screen.getByLabelText(/^Motif/i);
    fireEvent.change(motifInput, { target: { value: "Heures supplémentaires validées" } });

    vi.mocked(timeActions.arbitrateTimeEntry).mockResolvedValue({
      success: true,
      data: {} as any,
    });

    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(timeActions.arbitrateTimeEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          timeEntryId: "entry-1",
          qualification: "HEURES_MODIFIEES",
          arbitrationReason: "Heures supplémentaires validées",
        })
      );
    });
  });

  it("montre les échanges sur le même écran et permet de les valider", async () => {
    render(
      <TasksView
        discrepancies={mockDiscrepancies}
        swaps={mockSwaps}
        leaves={[]}
        followUp={noFollowUp}
      />
    );

    expect(screen.getByText("Jean Dupont")).toBeDefined();
    expect(screen.getByText("Sophie Martin")).toBeDefined();
    expect(screen.getByText(/Rendez-vous médical/i)).toBeDefined();

    vi.mocked(swapActions.arbitrateShiftSwap).mockResolvedValue({
      success: true,
      data: {} as any,
    });

    const approveBtn = screen.getByRole("button", { name: /Valider l'échange/i });
    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(swapActions.arbitrateShiftSwap).toHaveBeenCalledWith({
        swapId: "swap-1",
        approved: true,
      });
    });
  });

  it("accepte en une fois les heures pointées", async () => {
    vi.mocked(timeActions.arbitrateTimeEntry).mockResolvedValue({ success: true, data: {} as any });
    render(<TasksView discrepancies={mockDiscrepancies} swaps={[]} leaves={[]} followUp={noFollowUp} />);
    fireEvent.click(screen.getByRole("button", { name: "Accepter ces heures" }));
    await waitFor(() => expect(timeActions.arbitrateTimeEntry).toHaveBeenCalledWith(expect.objectContaining({
      correctedClockInTime: new Date("2025-06-02T09:02:00Z"), correctedClockOutTime: new Date("2025-06-02T16:15:00Z"),
      arbitrationReason: "Heures pointées acceptées",
    })));
  });

  it("n'invite pas à accepter une fin de service oubliée", () => {
    render(<TasksView discrepancies={[{ ...mockDiscrepancies[0], rawClockOut: null as any, roundedClockOut: null as any }]} swaps={[]} leaves={[]} followUp={noFollowUp} />);
    expect(screen.queryByRole("button", { name: "Accepter ces heures" })).toBeNull();
    expect(screen.getByText(/fin oubliée/)).toBeDefined();
  });

  it("dit clairement que tout est à jour", () => {
    render(<TasksView discrepancies={[]} swaps={[]} leaves={[]} followUp={noFollowUp} />);
    expect(screen.getByText("Tout est à jour.")).toBeDefined();
  });
});
