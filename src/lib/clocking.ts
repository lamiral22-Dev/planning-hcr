/**
 * Règles de pointage : quel service est pointé, et quel écart le manager doit arbitrer.
 * Fonctions pures, partagées par les actions serveur et les pages.
 */
export const CLOCKING_TOLERANCE_MINUTES = 10;
/** Un service se pointe au plus tôt deux heures avant son début. */
export const EARLY_CLOCK_IN_MINUTES = 120;
/** Au-delà, une prise de poste sans fin est un oubli : seul le manager peut la régulariser. */
export const FORGOTTEN_CLOCK_OUT_HOURS = 16;

const MINUTE = 60_000;

export interface PlannedShift {
  id: string;
  startTime: Date;
  endTime: Date;
}

export interface ClockedEntry {
  clockInTime: Date;
  rawClockOutTime: Date | null;
  correctedClockInTime?: Date | null;
  correctedClockOutTime?: Date | null;
}

export type ClockingQualification = "CONFORME" | "RETARD" | "HEURES_MODIFIEES";

export function isForgottenClockOut(entry: { clockInTime: Date }, now: Date): boolean {
  return now.getTime() - entry.clockInTime.getTime() > FORGOTTEN_CLOCK_OUT_HOURS * 60 * MINUTE;
}

/** Service à pointer maintenant : déjà commencé ou commençant dans les deux heures, et pas encore terminé. */
export function findShiftToClock<T extends PlannedShift>(shifts: T[], now: Date): T | null {
  return shifts
    .filter((shift) =>
      shift.startTime.getTime() - EARLY_CLOCK_IN_MINUTES * MINUTE <= now.getTime() && shift.endTime > now)
    .sort((a, b) => a.startTime.getTime() - b.startTime.getTime())[0] ?? null;
}

/**
 * Fin prévue du travail continu commencé avec ce service.
 * Deux services qui se suivent sans interruption (Préparation 8 h–11 h, Midi 11 h–15 h)
 * se pointent en une seule fois ; une coupure, elle, se pointe séparément.
 */
export function plannedBlockEnd(shift: PlannedShift, shifts: PlannedShift[]): Date {
  let end = shift.endTime;
  for (const next of [...shifts].sort((a, b) => a.startTime.getTime() - b.startTime.getTime())) {
    if (next.id !== shift.id && next.startTime >= shift.startTime && next.startTime <= end && next.endTime > end) {
      end = next.endTime;
    }
  }
  return end;
}

/** Vrai si un pointage clôturé recouvre déjà ce service (cas des services qui se suivent). */
export function isCoveredByEntry(shift: PlannedShift, entries: ClockedEntry[]): boolean {
  return entries.some((entry) => {
    const start = entry.correctedClockInTime ?? entry.clockInTime;
    const end = entry.correctedClockOutTime ?? entry.rawClockOutTime;
    return end !== null && start < shift.endTime &&
      end.getTime() > shift.startTime.getTime() + CLOCKING_TOLERANCE_MINUTES * MINUTE;
  });
}

/** Compare les heures réelles au planning. Tout écart au-delà de la tolérance part à l'arbitrage. */
export function qualifyClocking(
  actual: { start: Date; end: Date },
  planned: { start: Date; end: Date } | null,
): ClockingQualification {
  if (!planned) return "HEURES_MODIFIEES";
  const tolerance = CLOCKING_TOLERANCE_MINUTES * MINUTE;
  if (actual.start.getTime() - planned.start.getTime() > tolerance) return "RETARD";
  if (planned.start.getTime() - actual.start.getTime() > tolerance) return "HEURES_MODIFIEES";
  return Math.abs(actual.end.getTime() - planned.end.getTime()) > tolerance ? "HEURES_MODIFIEES" : "CONFORME";
}
