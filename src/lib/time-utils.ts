import { toZonedTime, fromZonedTime } from "date-fns-tz";
import { addDays, format, differenceInCalendarDays } from "date-fns";
import { fr } from "date-fns/locale";

export const APP_TIMEZONE = "Europe/Paris";

export function toAppTime(date: Date): Date {
  return toZonedTime(date, APP_TIMEZONE);
}

export function fromAppTime(date: Date): Date {
  return fromZonedTime(date, APP_TIMEZONE);
}

export const INVALID_SHIFT_TIME_MESSAGE = "L'heure de fin doit être postérieure à l'heure de début.";

export function isOvernightTime(start: string, end: string): boolean {
  return start > "17:00" && end < "05:00" && end < start;
}

export function isValidShiftTimes(start: string, end: string): boolean {
  return end > start || isOvernightTime(start, end);
}

export function shiftDatesForDay(day: string, start: string, end: string): { startTime: Date; endTime: Date } {
  if (!isValidShiftTimes(start, end)) throw new Error(INVALID_SHIFT_TIME_MESSAGE);
  const endDay = isOvernightTime(start, end)
    ? format(addDays(new Date(`${day}T12:00:00`), 1), "yyyy-MM-dd")
    : day;
  return {
    startTime: fromZonedTime(`${day}T${start}:00`, APP_TIMEZONE),
    endTime: fromZonedTime(`${endDay}T${end}:00`, APP_TIMEZONE),
  };
}

export function isValidShiftInterval(start: Date, end: Date): boolean {
  if (end <= start) return false;
  const localStart = toAppTime(start);
  const localEnd = toAppTime(end);
  const days = differenceInCalendarDays(localEnd, localStart);
  if (days === 0) return true;
  return days === 1 && isOvernightTime(format(localStart, "HH:mm"), format(localEnd, "HH:mm"));
}

/** Heure affichée à Paris (HH:mm), quel que soit le fuseau du serveur ou de l'appareil. */
export function formatAppTime(date: Date | string): string {
  return format(toAppTime(new Date(date)), "HH:mm");
}

/** Jour à Paris au format yyyy-MM-dd. */
export function appDayKey(date: Date | string): string {
  return format(toAppTime(new Date(date)), "yyyy-MM-dd");
}

/** Jour lisible à Paris, par exemple « lun. 4 janv. ». */
export function formatAppDay(date: Date | string): string {
  return format(toAppTime(new Date(date)), "EEE d MMM", { locale: fr });
}

/**
 * Convertit deux heures saisies (HH:mm, heure de Paris) en dates réelles.
 * Une fin antérieure ou égale au début est comptée le lendemain.
 */
export function appInterval(day: string, start: string, end: string): { startTime: Date; endTime: Date } {
  const endDay = end > start ? day : format(addDays(new Date(`${day}T12:00:00`), 1), "yyyy-MM-dd");
  return {
    startTime: fromZonedTime(`${day}T${start}:00`, APP_TIMEZONE),
    endTime: fromZonedTime(`${endDay}T${end}:00`, APP_TIMEZONE),
  };
}
