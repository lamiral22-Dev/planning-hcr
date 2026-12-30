import { describe, expect, it } from "vitest";
import { fromZonedTime } from "date-fns-tz";
import { findShiftToClock, isCoveredByEntry, isForgottenClockOut, plannedBlockEnd, qualifyClocking } from "@/lib/clocking";

const at = (time: string, day = "2027-01-04") => fromZonedTime(`${day}T${time}:00`, "Europe/Paris");
const shift = (id: string, start: string, end: string) => ({ id, startTime: at(start), endTime: at(end) });
const prep = shift("prep", "08:00", "11:00");
const midi = shift("midi", "11:00", "15:00");
const soir = shift("soir", "18:00", "22:00");
const day = [prep, midi, soir];

describe("service à pointer", () => {
  it("rattache le service en cours ou celui qui commence dans les deux heures", () => {
    expect(findShiftToClock(day, at("07:50"))?.id).toBe("prep");
    expect(findShiftToClock([midi, soir], at("16:30"))?.id).toBe("soir");
  });
  it("ne rattache ni un service terminé ni un service encore lointain", () => {
    expect(findShiftToClock([soir], at("15:30"))).toBeNull();
    expect(findShiftToClock([midi], at("15:01"))).toBeNull();
  });
});

describe("services qui se suivent", () => {
  it("réunit Préparation et Midi mais s'arrête à la coupure", () => {
    expect(plannedBlockEnd(prep, day)).toEqual(at("15:00"));
    expect(plannedBlockEnd(soir, day)).toEqual(at("22:00"));
  });
  it("considère Midi comme pointé par un pointage de 8 h à 15 h", () => {
    const entry = { clockInTime: at("08:00"), rawClockOutTime: at("15:02") };
    expect(isCoveredByEntry(midi, [entry])).toBe(true);
    expect(isCoveredByEntry(soir, [entry])).toBe(false);
  });
  it("ne considère pas Midi comme pointé si la personne part à la fin de la Préparation", () => {
    expect(isCoveredByEntry(midi, [{ clockInTime: at("08:00"), rawClockOutTime: at("11:05") }])).toBe(false);
  });
});

describe("écarts avec le planning", () => {
  const planned = { start: at("11:00"), end: at("15:00") };
  it.each([
    ["11:04", "15:08", "CONFORME"],
    ["11:10", "14:50", "CONFORME"],
    ["11:37", "17:03", "RETARD"],
    ["11:00", "17:03", "HEURES_MODIFIEES"],
    ["11:00", "14:30", "HEURES_MODIFIEES"],
    ["10:15", "15:00", "HEURES_MODIFIEES"],
  ])("de %s à %s : %s", (start, end, expected) => {
    expect(qualifyClocking({ start: at(start), end: at(end) }, planned)).toBe(expected);
  });
  it("soumet toujours au manager un service non prévu", () => {
    expect(qualifyClocking({ start: at("11:00"), end: at("15:00") }, null)).toBe("HEURES_MODIFIEES");
  });
  it("traite comme oubliée une fin absente depuis plus de seize heures", () => {
    expect(isForgottenClockOut({ clockInTime: at("18:58") }, at("23:30"))).toBe(false);
    expect(isForgottenClockOut({ clockInTime: at("18:58") }, at("12:00", "2027-01-05"))).toBe(true);
  });
});
