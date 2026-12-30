/**
 * Moteur de règles HCR
 * Règles légales obligatoires (repos quotidien 11h, plafond hebdomadaire 48h, 2 jours de repos hebdo, délai de prévenance 8 jours, arrondi de pointage)
 */

import {
  differenceInCalendarDays,
  differenceInMilliseconds,
  startOfWeek,
  endOfWeek,
  addDays,
  format,
  eachDayOfInterval,
  max as dateMax,
  min as dateMin,
} from "date-fns";
import { toZonedTime, fromZonedTime } from "date-fns-tz";
import { APP_TIMEZONE } from "./time-utils";

export const HCR_RULES = {
  MIN_DAILY_REST_HOURS: 11,
  MAX_DAILY_AMPLITUDE_HOURS: 13,
  MAX_WEEKLY_HOURS: 48,
  MIN_WEEKLY_REST_DAYS: 2,
  MAX_CONSECUTIVE_WORKED_DAYS: 5,
  DEFAULT_NOTICE_PERIOD_DAYS: 8,
  DEFAULT_ROUNDING_MINUTES: 15,
} as const;

export interface ShiftTimeInterval {
  id?: string;
  startTime: Date;
  endTime: Date;
}

export type RoundingMode = "nearest" | "floor" | "ceil";

export interface NoticePeriodResult {
  isCompliant: boolean;
  daysDifference: number;
  requiresDerogation: boolean;
}

export interface WeeklyHoursResult {
  isValid: boolean;
  totalHours: number;
  remainingHours: number;
}

export interface WeeklyRestDaysResult {
  isValid: boolean;
  workedDaysCount: number;
  restDaysCount: number;
}

export interface ConsecutiveDaysResult {
  isValid: boolean;
  maxConsecutiveFound: number;
}

export interface ShiftSwapValidationResult {
  isEligible: boolean;
  errors: string[];
}

/**
 * Filtre des services utiles aux contrôles : aucune règle ne regarde à plus d'une semaine de distance,
 * inutile donc de relire tout l'historique du salarié.
 */
export function shiftsAround({ startTime, endTime }: ShiftTimeInterval) {
  return { startTime: { lt: addDays(endTime, 14) }, endTime: { gt: addDays(startTime, -14) } };
}

/**
 * 1. Repos quotidien (11h)
 * Vérifie que l'écart entre la fin du shift précédent et le début du shift suivant est >= 11h.
 */
export function checkDailyRest(
  previousShiftEnd: Date,
  nextShiftStart: Date,
  minHours: number = HCR_RULES.MIN_DAILY_REST_HOURS
): boolean {
  const diffInMs = differenceInMilliseconds(nextShiftStart, previousShiftEnd);
  const diffInHours = diffInMs / (1000 * 60 * 60);
  return diffInHours >= minHours;
}

/**
 * Vérifie le repos quotidien sur une liste de shifts.
 * Les services d'une même journée sont regroupés par date de début à Paris.
 */
export function validateConsecutiveShiftsDailyRest(
  shifts: ShiftTimeInterval[],
  minHours: number = HCR_RULES.MIN_DAILY_REST_HOURS,
  timeZone: string = APP_TIMEZONE
): { isValid: boolean; violationIndex?: number; reason?: "overlap" | "amplitude" | "rest" } {
  const sortedShifts = [...shifts].sort(
    (a, b) => a.startTime.getTime() - b.startTime.getTime()
  );

  let dayStart: Date | undefined;
  let dayKey = "";
  let latestEnd: Date | undefined;
  for (let i = 0; i < sortedShifts.length; i++) {
    const shift = sortedShifts[i];
    const key = format(toZonedTime(shift.startTime, timeZone), "yyyy-MM-dd");
    if (latestEnd && shift.startTime < latestEnd) {
      return { isValid: false, violationIndex: Math.max(0, i - 1), reason: "overlap" };
    }
    if (key !== dayKey) {
      if (latestEnd && !checkDailyRest(latestEnd, shift.startTime, minHours)) {
        return { isValid: false, violationIndex: Math.max(0, i - 1), reason: "rest" };
      }
      dayKey = key;
      dayStart = shift.startTime;
    }
    latestEnd = shift.endTime;
    if (dayStart && differenceInMilliseconds(latestEnd, dayStart) > HCR_RULES.MAX_DAILY_AMPLITUDE_HOURS * 3600000) {
      return { isValid: false, violationIndex: Math.max(0, i - 1), reason: "amplitude" };
    }
  }

  return { isValid: true };
}

/**
 * Contrôle uniquement les règles quotidiennes auxquelles participe le shift projeté.
 * Les irrégularités historiques d'autres journées ne doivent pas empêcher son affectation.
 */
export function validateProjectedShiftDailyRest(
  existing: ShiftTimeInterval[],
  projected: ShiftTimeInterval,
  minHours: number = HCR_RULES.MIN_DAILY_REST_HOURS,
  timeZone: string = APP_TIMEZONE
): { isValid: boolean; reason?: "overlap" | "amplitude" | "rest" } {
  if (existing.some((shift) => projected.startTime < shift.endTime && projected.endTime > shift.startTime)) {
    return { isValid: false, reason: "overlap" };
  }

  const key = (date: Date) => format(toZonedTime(date, timeZone), "yyyy-MM-dd");
  const projectedDay = key(projected.startTime);
  const sameDay = existing.filter((shift) => key(shift.startTime) === projectedDay);
  const earliest = Math.min(projected.startTime.getTime(), ...sameDay.map((shift) => shift.startTime.getTime()));
  const latest = Math.max(projected.endTime.getTime(), ...sameDay.map((shift) => shift.endTime.getTime()));
  if (latest - earliest > HCR_RULES.MAX_DAILY_AMPLITUDE_HOURS * 3600000) {
    return { isValid: false, reason: "amplitude" };
  }

  const before = existing.filter((shift) => key(shift.startTime) < projectedDay);
  const after = existing.filter((shift) => key(shift.startTime) > projectedDay);
  const previousEnd = before.reduce<number | null>((max, shift) =>
    max === null ? shift.endTime.getTime() : Math.max(max, shift.endTime.getTime()), null);
  const nextStart = after.reduce<number | null>((min, shift) =>
    min === null ? shift.startTime.getTime() : Math.min(min, shift.startTime.getTime()), null);
  if ((previousEnd !== null && !checkDailyRest(new Date(previousEnd), new Date(earliest), minHours)) ||
      (nextStart !== null && !checkDailyRest(new Date(latest), new Date(nextStart), minHours))) {
    return { isValid: false, reason: "rest" };
  }
  return { isValid: true };
}

/** Identifie les deux services aux bornes d'un repos inter-journalier insuffisant. */
export function dailyRestViolationShiftIds(
  shifts: (ShiftTimeInterval & { id: string })[],
  minHours: number = HCR_RULES.MIN_DAILY_REST_HOURS,
  timeZone: string = APP_TIMEZONE
): Set<string> {
  const days = new Map<string, (ShiftTimeInterval & { id: string })[]>();
  for (const shift of shifts) {
    const key = format(toZonedTime(shift.startTime, timeZone), "yyyy-MM-dd");
    days.set(key, [...(days.get(key) ?? []), shift]);
  }
  const keys = [...days.keys()].sort();
  const violations = new Set<string>();
  for (let i = 1; i < keys.length; i++) {
    const previous = days.get(keys[i - 1])!.reduce((last, shift) => shift.endTime > last.endTime ? shift : last);
    const next = days.get(keys[i])!.reduce((first, shift) => shift.startTime < first.startTime ? shift : first);
    if (previous.endTime <= next.startTime && !checkDailyRest(previous.endTime, next.startTime, minHours)) {
      violations.add(previous.id);
      violations.add(next.id);
    }
  }
  return violations;
}

/**
 * Calcule les bornes d'une semaine civile, fin exclusive, dans un fuseau donné.
 */
function getCivilWeekBounds(targetDate: Date, timeZone: string = APP_TIMEZONE) {
  // Convert targetDate to the target timezone
  const zonedDate = toZonedTime(targetDate, timeZone);

  // Semaine civile : lundi (weekStartsOn: 1) à dimanche
  const startOfZonedWeek = startOfWeek(zonedDate, { weekStartsOn: 1 });
  const endOfZonedWeek = addDays(startOfZonedWeek, 7);

  // Convert back to absolute UTC Dates
  const utcStart = fromZonedTime(startOfZonedWeek, timeZone);
  const utcEnd = fromZonedTime(endOfZonedWeek, timeZone);

  return { start: utcStart, end: utcEnd };
}

/**
 * 2. Plafond hebdomadaire (48h)
 * Calcule le cumul exact d'heures sur la semaine civile dans le fuseau spécifié.
 * Gère avec exactitude les shifts chevauchant deux semaines civiles.
 */
export function calculateWeeklyHours(
  shifts: ShiftTimeInterval[],
  targetDate: Date,
  timeZone: string = APP_TIMEZONE
): number {
  const { start: weekStart, end: weekEnd } = getCivilWeekBounds(
    targetDate,
    timeZone
  );

  let totalMs = 0;

  for (const shift of shifts) {
    // Calcul de l'intersection entre le créneau du shift et la semaine civile
    const effectiveStart = dateMax([shift.startTime, weekStart]);
    const effectiveEnd = dateMin([shift.endTime, weekEnd]);

    if (effectiveStart < effectiveEnd) {
      totalMs += differenceInMilliseconds(effectiveEnd, effectiveStart);
    }
  }

  return totalMs / (1000 * 60 * 60);
}

/**
 * Valide que l'ajout d'un shift projeté ne fait pas dépasser les 48h sur aucune semaine civile couverte.
 */
export function validateWeeklyHours(
  existingShifts: ShiftTimeInterval[],
  projectedShift: ShiftTimeInterval,
  maxHours: number = HCR_RULES.MAX_WEEKLY_HOURS,
  timeZone: string = APP_TIMEZONE
): WeeklyHoursResult {
  const allShifts = [...existingShifts, projectedShift];

  // Le shift projeté peut chevaucher le début de semaine et la fin de semaine
  const datesToCheck = [projectedShift.startTime, projectedShift.endTime];
  let maxFoundHours = 0;

  for (const date of datesToCheck) {
    const weeklyHours = calculateWeeklyHours(allShifts, date, timeZone);
    if (weeklyHours > maxFoundHours) {
      maxFoundHours = weeklyHours;
    }
  }

  const remaining = Number(Math.max(0, maxHours - maxFoundHours).toFixed(2));

  return {
    isValid: maxFoundHours <= maxHours,
    totalHours: Number(maxFoundHours.toFixed(2)),
    remainingHours: remaining,
  };
}

/**
 * Extrait l'ensemble des dates calendaires (YYYY-MM-DD) touchées par un ensemble de shifts dans le fuseau horaire.
 */
function getWorkedCalendarDays(
  shifts: ShiftTimeInterval[],
  timeZone: string = APP_TIMEZONE
): Set<string> {
  const workedDays = new Set<string>();

  for (const shift of shifts) {
    const zonedStart = toZonedTime(shift.startTime, timeZone);
    const zonedEnd = toZonedTime(shift.endTime, timeZone);

    // Liste des jours calendaires traversés par le shift
    const daysInterval = eachDayOfInterval({
      start: zonedStart,
      end: zonedEnd,
    });

    for (const d of daysInterval) {
      // Si la fin du shift tombe pile à minuit (ex: 20:00 - 00:00), le jour suivant n'a pas été travaillé
      if (
        d.getTime() === daysInterval[daysInterval.length - 1].getTime() &&
        daysInterval.length > 1 &&
        zonedEnd.getHours() === 0 &&
        zonedEnd.getMinutes() === 0 &&
        zonedEnd.getSeconds() === 0 &&
        zonedEnd.getMilliseconds() === 0
      ) {
        continue;
      }
      workedDays.add(format(d, "yyyy-MM-dd"));
    }
  }

  return workedDays;
}

/**
 * 3. Repos hebdomadaire (2 jours / semaine civile)
 * Décompte les jours travaillés sur la semaine civile lundi-dimanche.
 * Valide si le nombre de jours travaillés est <= 5 (donc >= 2 jours de repos).
 */
export function validateWeeklyRestDays(
  shifts: ShiftTimeInterval[],
  weekDate: Date,
  timeZone: string = APP_TIMEZONE
): WeeklyRestDaysResult {
  const zonedDate = toZonedTime(weekDate, timeZone);
  const startOfZonedWeek = startOfWeek(zonedDate, { weekStartsOn: 1 });
  const endOfZonedWeek = endOfWeek(zonedDate, { weekStartsOn: 1 });

  const weekDays = eachDayOfInterval({
    start: startOfZonedWeek,
    end: endOfZonedWeek,
  });

  const workedCalendarDays = getWorkedCalendarDays(shifts, timeZone);

  let workedDaysCount = 0;
  for (const day of weekDays) {
    const dayStr = format(day, "yyyy-MM-dd");
    if (workedCalendarDays.has(dayStr)) {
      workedDaysCount++;
    }
  }

  const restDaysCount = Math.max(0, 7 - workedDaysCount);
  const isValid = restDaysCount >= HCR_RULES.MIN_WEEKLY_REST_DAYS;

  return {
    isValid,
    workedDaysCount,
    restDaysCount,
  };
}

/**
 * Vérifie le nombre maximal de jours consécutifs travaillés.
 * Interdiction de planifier plus de 5 jours consécutifs de travail (même à cheval sur deux semaines).
 */
export function validateMaxConsecutiveWorkedDays(
  shifts: ShiftTimeInterval[],
  maxConsecutiveDays: number = HCR_RULES.MAX_CONSECUTIVE_WORKED_DAYS,
  timeZone: string = APP_TIMEZONE
): ConsecutiveDaysResult {
  if (shifts.length === 0) {
    return { isValid: true, maxConsecutiveFound: 0 };
  }

  const workedDaysSet = getWorkedCalendarDays(shifts, timeZone);
  const sortedDates = Array.from(workedDaysSet).sort();

  if (sortedDates.length === 0) {
    return { isValid: true, maxConsecutiveFound: 0 };
  }

  let maxConsecutive = 1;
  let currentConsecutive = 1;

  for (let i = 0; i < sortedDates.length - 1; i++) {
    const currentDate = new Date(sortedDates[i]);
    const nextDate = new Date(sortedDates[i + 1]);

    const diffDays = differenceInCalendarDays(nextDate, currentDate);

    if (diffDays === 1) {
      currentConsecutive++;
      if (currentConsecutive > maxConsecutive) {
        maxConsecutive = currentConsecutive;
      }
    } else {
      currentConsecutive = 1;
    }
  }

  return {
    isValid: maxConsecutive <= maxConsecutiveDays,
    maxConsecutiveFound: maxConsecutive,
  };
}

/**
 * 4. Délai de prévenance (8 jours calendaires par défaut)
 * Détecte si l'attribution/modification intervient à moins de 8 jours par rapport à la date de référence.
 * Si différence < 8 jours => déclenche obligatoirement requiresDerogation: true (statut EN_ATTENTE_DEROGATION).
 */
export function checkNoticePeriod(
  shiftStartTime: Date,
  referenceDate: Date = new Date(),
  noticeDelayDays: number = HCR_RULES.DEFAULT_NOTICE_PERIOD_DAYS,
  timeZone: string = APP_TIMEZONE
): NoticePeriodResult {
  const zonedShift = toZonedTime(shiftStartTime, timeZone);
  const zonedRef = toZonedTime(referenceDate, timeZone);

  const daysDifference = differenceInCalendarDays(zonedShift, zonedRef);
  const isCompliant = daysDifference >= noticeDelayDays;

  return {
    isCompliant,
    daysDifference,
    requiresDerogation: !isCompliant,
  };
}

/**
 * 5. Règle d'arrondi au quart d'heure (15 min)
 * Arrondi automatique standardisé sur le pointage brut de sortie.
 * Exemples en mode "nearest" (15 min) :
 *  - 17h07 -> 17h00 (7 <= 7.5 min)
 *  - 17h08 -> 17h15 (8 > 7.5 min)
 */
export function roundClockOutTime(
  rawClockOut: Date,
  intervalMinutes: number = HCR_RULES.DEFAULT_ROUNDING_MINUTES,
  mode: RoundingMode = "nearest"
): Date {
  const intervalMs = intervalMinutes * 60 * 1000;
  const time = rawClockOut.getTime();

  let roundedTime: number;

  switch (mode) {
    case "floor":
      roundedTime = Math.floor(time / intervalMs) * intervalMs;
      break;
    case "ceil":
      roundedTime = Math.ceil(time / intervalMs) * intervalMs;
      break;
    case "nearest":
    default:
      roundedTime = Math.round(time / intervalMs) * intervalMs;
      break;
  }

  return new Date(roundedTime);
}

/**
 * 6. Validation d'un échange de shift (ShiftSwap)
 * Certifie qu'un salarié repreneur est légalement éligible à reprendre un shift sans enfreindre :
 *  - Le repos quotidien de 11h (par rapport à ses shifts existants avant et après)
 *  - Le plafond hebdomadaire de 48h
 *  - Le repos hebdomadaire de 2 jours (max 5 jours consécutifs travaillés)
 */
export function validateShiftSwapEligibility(
  targetUserExistingShifts: ShiftTimeInterval[],
  shiftToTake: ShiftTimeInterval,
  options?: {
    maxWeeklyHours?: number;
    minDailyRestHours?: number;
    timeZone?: string;
  }
): ShiftSwapValidationResult {
  const maxWeeklyHours = options?.maxWeeklyHours ?? HCR_RULES.MAX_WEEKLY_HOURS;
  const minDailyRestHours =
    options?.minDailyRestHours ?? HCR_RULES.MIN_DAILY_REST_HOURS;
  const timeZone = options?.timeZone ?? APP_TIMEZONE;

  const errors: string[] = [];

  // Vérifier d'abord s'il y a chevauchement direct avec un shift existant
  const hasOverlap = targetUserExistingShifts.some(
    (existing) =>
      shiftToTake.startTime < existing.endTime &&
      shiftToTake.endTime > existing.startTime
  );

  if (hasOverlap) {
    errors.push("Le créneau chevauche un shift déjà existant du salarié.");
  }

  // 1. Repos quotidien (11h)
  const combinedShifts = [...targetUserExistingShifts, shiftToTake];
  const restValidation = validateProjectedShiftDailyRest(
    targetUserExistingShifts,
    shiftToTake,
    minDailyRestHours,
    timeZone
  );
  if (!restValidation.isValid) {
    if (restValidation.reason === "amplitude") {
      errors.push("Dépassement de l'amplitude journalière maximale de 13h.");
    } else if (restValidation.reason === "rest") {
      errors.push(`Non-respect du repos quotidien légal (${minDailyRestHours}h consécutives obligatoires).`);
    }
  }

  // 2. Plafond hebdomadaire (48h)
  const weeklyHoursValidation = validateWeeklyHours(
    targetUserExistingShifts,
    shiftToTake,
    maxWeeklyHours,
    timeZone
  );
  if (!weeklyHoursValidation.isValid) {
    errors.push(
      `Dépassement du plafond hebdomadaire de ${maxWeeklyHours}h (cumul projeté : ${weeklyHoursValidation.totalHours}h).`
    );
  }

  // 3. Repos hebdomadaire (2 jours / max 5 jours consécutifs)
  const weeklyRestValidation = validateWeeklyRestDays(
    combinedShifts,
    shiftToTake.startTime,
    timeZone
  );
  const endWeekRestValidation = validateWeeklyRestDays(combinedShifts, shiftToTake.endTime, timeZone);
  if (!weeklyRestValidation.isValid || !endWeekRestValidation.isValid) {
    const invalidWeek = weeklyRestValidation.isValid ? endWeekRestValidation : weeklyRestValidation;
    errors.push(
      `Non-respect du repos hebdomadaire (minimum ${HCR_RULES.MIN_WEEKLY_REST_DAYS} jours de repos requis par semaine civile, actuellement ${invalidWeek.restDaysCount} jours).`
    );
  }

  const consecutiveDaysValidation = validateMaxConsecutiveWorkedDays(
    combinedShifts,
    HCR_RULES.MAX_CONSECUTIVE_WORKED_DAYS,
    timeZone
  );
  if (!consecutiveDaysValidation.isValid) {
    errors.push(
      `Dépassement du maximum légal de ${HCR_RULES.MAX_CONSECUTIVE_WORKED_DAYS} jours consécutifs de travail (${consecutiveDaysValidation.maxConsecutiveFound} jours consécutifs).`
    );
  }

  return {
    isEligible: errors.length === 0,
    errors,
  };
}
