import { describe, expect, it, vi } from "vitest";
import { findOpenPlaces } from "../manager-tasks";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const salle = { id: "salle", name: "Salle midi", closedDays: [1], requiredCount: 2 };
const shift = (day: string) => ({ slotId: "salle", startTime: new Date(`${day}T10:00:00Z`) });

describe("findOpenPlaces", () => {
  it("compte les places manquantes et ignore les jours fermés", () => {
    // Lundi 4 janvier 2027 fermé, mardi 5 : une personne sur deux, mercredi 6 : complet
    expect(findOpenPlaces([salle], [shift("2027-01-05"), shift("2027-01-06"), shift("2027-01-06")], [], ["2027-01-04", "2027-01-05", "2027-01-06"]))
      .toEqual([{ day: "2027-01-05", slotName: "Salle midi", missing: 1 }]);
  });

  it("tient compte d'une ouverture ou d'une fermeture exceptionnelle", () => {
    const closures = [
      { slotId: "salle", date: new Date("2027-01-04T00:00:00Z"), isClosed: false },
      { slotId: "salle", date: new Date("2027-01-05T00:00:00Z"), isClosed: true },
    ];
    expect(findOpenPlaces([salle], [], closures, ["2027-01-04", "2027-01-05"])).toEqual([{ day: "2027-01-04", slotName: "Salle midi", missing: 2 }]);
  });
});
