import { format } from "date-fns";
import { formatAppTime } from "@/lib/time-utils";

export interface RestaurantEmployee {
  id: string;
  name: string;
  contractWeeklyHours: number;
  cpTakenDays: number;
  cpRemainingDays: number;
}

export interface RestaurantSlot {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  closedDays: number[];
  requiredCount: number;
}

export interface RestaurantShift {
  id: string;
  slotId: string | null;
  userId: string;
  startTime: string;
  endTime: string;
  status: string;
  isLateModification: boolean;
  acknowledgedAt: string | null;
  pendingReplacements: { id: string; proposedUserName: string }[];
}

export interface RestaurantClosure {
  slotId: string;
  date: string;
  closed: boolean;
}

export interface RestaurantLeave {
  id: string;
  userId: string;
  name: string;
  type: string;
  status: string;
  startDate: string;
  endDate: string;
  dayPeriod?: string;
}

/** Une case de la grille : un poste, un jour, et les personnes prévues. */
export interface PlanningCell {
  slot: RestaurantSlot;
  day: Date;
  closed: boolean;
  people: { shift: RestaurantShift; name: string; alerts: string[] }[];
}

export interface EmployeeHours {
  weekly: number;
  monthly: number;
  onLeave: boolean;
}

export function dateKey(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

/** Heures lisibles : 33.5 devient « 33 h 30 ». */
export function formatHours(hours: number): string {
  const minutes = Math.round(Math.abs(hours) * 60);
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${String(minutes % 60).padStart(2, "0")}` : ""}`;
}

export function shiftHours(shift: { startTime: string; endTime: string }): string {
  return `${formatAppTime(shift.startTime)}–${formatAppTime(shift.endTime)}`;
}

export function leaveLabel(leave: RestaurantLeave): string {
  return leave.type === "AUTRE_MOTIF" ? "CP autre motif" : leave.type === "REPOS" ? "Repos" : leave.type;
}
