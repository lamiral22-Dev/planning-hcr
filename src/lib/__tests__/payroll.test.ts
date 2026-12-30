import { describe, expect, it, vi } from "vitest";
import { payrollPeriod, summarizePayroll } from "@/lib/payroll";
import { buildPayrollRow, type TimeEntryWithRelations } from "@/lib/export-utils";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const entry = (data: object) => ({
  userId: "a", shift: null, qualification: "CONFORME", correctedClockInTime: null, correctedClockOutTime: null,
  user: { id: "a", matricule: "S1", firstName: "A", lastName: "B" }, ...data,
}) as unknown as TimeEntryWithRelations;

describe("paie du mois", () => {
  it("borne le mois à l'heure de Paris, été comme hiver", () => {
    expect(payrollPeriod(2026, 12)).toEqual({ start: new Date("2026-11-30T23:00:00Z"), end: new Date("2026-12-31T23:00:00Z") });
    expect(payrollPeriod(2027, 7).start).toEqual(new Date("2027-06-30T22:00:00Z"));
  });

  it("additionne les heures corrigées par le manager, comme le fichier exporté", () => {
    const corrected = entry({
      clockInTime: new Date("2027-01-04T10:00:00Z"), rawClockOutTime: new Date("2027-01-04T16:03:00Z"),
      roundedClockOutTime: new Date("2027-01-04T16:00:00Z"), correctedClockOutTime: new Date("2027-01-04T14:00:00Z"),
      qualification: "HEURES_MODIFIEES",
    });
    const sick = entry({
      userId: "b", clockInTime: new Date("2027-01-05T10:00:00Z"), rawClockOutTime: new Date("2027-01-05T10:00:00Z"),
      roundedClockOutTime: new Date("2027-01-05T10:00:00Z"), qualification: "MALADIE",
    });
    expect(summarizePayroll([corrected, sick])).toEqual({ totalHours: 4, totalAbsences: 1, totalEmployees: 2 });
  });

  it("laisse vide l'heure de fin d'un oubli non régularisé", () => {
    const row = buildPayrollRow(entry({ clockInTime: new Date("2027-01-04T10:00:00Z"), rawClockOutTime: null, roundedClockOutTime: null }));
    expect(row).toMatchObject({ Heure_Debut: "11:00", Heure_Fin: "", Total_Heures: "0.00" });
  });
});
