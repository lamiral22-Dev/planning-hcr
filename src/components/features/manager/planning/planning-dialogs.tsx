"use client";

import { useState } from "react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { formatAppDay, formatAppTime } from "@/lib/time-utils";
import { contractGap } from "./hours-recap";
import { dateKey, formatHours, type EmployeeHours, type PlanningCell, type RestaurantEmployee, type RestaurantLeave, type RestaurantShift, type RestaurantSlot } from "./planning-types";

const FIELD = "mt-1 min-h-11 w-full rounded border p-2";

/** Choix d'une personne pour un poste et un jour, avec ce que chacun a déjà de prévu. */
export function CellDialog({ cell, employees, hours, leaves, pending, onAssign, onToggleClosed, onClose }: {
  cell: PlanningCell;
  employees: RestaurantEmployee[];
  hours: Map<string, EmployeeHours>;
  leaves: RestaurantLeave[];
  pending: boolean;
  onAssign: (employeeId: string) => void;
  onToggleClosed: () => void;
  onClose: () => void;
}) {
  const key = dateKey(cell.day);
  const present = new Set(cell.people.map((person) => person.shift.userId));
  const absent = new Map(leaves
    .filter((leave) => leave.status === "APPROUVE" && leave.startDate <= key && leave.endDate >= key)
    .map((leave) => [leave.userId, leave]));
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={`${cell.slot.name} · ${format(cell.day, "EEEE d MMMM", { locale: fr })}`}
      description={cell.closed ? "Ce poste est fermé ce jour-là." : `${cell.slot.startTime}–${cell.slot.endTime} · ${cell.people.length} sur ${cell.slot.requiredCount} prévu${cell.people.length > 1 ? "s" : ""}`}
    >
      <div className="space-y-4">
        {!cell.closed && (
          <ul className="space-y-2">
            {employees.filter((employee) => !present.has(employee.id)).map((employee) => {
              const own = hours.get(employee.id) ?? { weekly: 0, monthly: 0, onLeave: false };
              return (
                <li key={employee.id}>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => onAssign(employee.id)}
                    className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg border border-slate-300 px-3 py-2 text-left hover:border-blue-500 hover:bg-blue-50 disabled:opacity-50"
                  >
                    <span className="font-semibold">{employee.name}</span>
                    <span className="text-right text-sm text-slate-700">
                      {absent.has(employee.id)
                        ? <span className="font-semibold text-amber-800">Absence validée</span>
                        : <>{formatHours(own.weekly)} sur {formatHours(employee.contractWeeklyHours)} <span className={`block text-xs font-semibold ${contractGap(employee, own).className}`}>{contractGap(employee, own).label}</span></>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {cell.people.length === 0 && (
          <Button variant="outline" className="h-11 w-full" disabled={pending} onClick={onToggleClosed}>
            {cell.closed ? "Rouvrir ce poste ce jour-là" : "Fermer ce poste ce jour-là"}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

export function ShiftDialog({ shift, name, slotName, candidates, pending, onSave, onReplace, onRemove, onClose }: {
  shift: RestaurantShift;
  name: string;
  slotName: string;
  /** Vide quand le poste n'existe plus : le remplacement n'est alors pas proposé. */
  candidates: RestaurantEmployee[];
  pending: boolean;
  onSave: (start: string, end: string) => void;
  onReplace: (employeeId: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [replacement, setReplacement] = useState("");
  return (
    <Dialog isOpen onClose={onClose} title={name} description={`${slotName} · ${formatAppDay(shift.startTime)}`}>
      <div className="space-y-5">
        {shift.pendingReplacements.length > 0 && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
            Remplacement par {shift.pendingReplacements.map((request) => request.proposedUserName).join(", ")} : l&apos;accord de {name} est attendu.
          </p>
        )}
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          onSave(String(data.get("startTime")), String(data.get("endTime")));
        }}>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">Début<input name="startTime" type="time" required defaultValue={formatAppTime(shift.startTime)} className={FIELD} /></label>
            <label className="text-sm">Fin<input name="endTime" type="time" required defaultValue={formatAppTime(shift.endTime)} className={FIELD} /></label>
          </div>
          <Button type="submit" className="h-11 w-full" disabled={pending}>Enregistrer les horaires</Button>
        </form>
        {candidates.length > 0 && (
          <div className="space-y-2 border-t pt-4">
            <label className="block text-sm">Remplacer par
              <select value={replacement} onChange={(event) => setReplacement(event.target.value)} className={FIELD}>
                <option value="">Choisir une personne</option>
                {candidates.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
              </select>
            </label>
            <Button variant="outline" className="h-11 w-full" disabled={pending || !replacement} onClick={() => onReplace(replacement)}>Remplacer {name}</Button>
          </div>
        )}
        <Button variant="outline" className="h-11 w-full border-red-200 text-red-700" disabled={pending} onClick={onRemove}>Retirer {name} de ce service</Button>
      </div>
    </Dialog>
  );
}

export function SlotDialog({ slot, pending, onSave, onArchive, onClose }: {
  slot: RestaurantSlot;
  pending: boolean;
  onSave: (values: Record<string, unknown>) => void;
  onArchive: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog isOpen onClose={onClose} title={slot.id ? "Modifier le poste" : "Ajouter un poste"}>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        onSave({
          id: slot.id || undefined, name: data.get("name"), startTime: data.get("startTime"), endTime: data.get("endTime"),
          requiredCount: data.get("requiredCount"), closedDays: data.getAll("closedDays").map(Number), isActive: true,
        });
      }}>
        <label className="block text-sm">Nom du poste<input name="name" required maxLength={80} defaultValue={slot.name} className={FIELD} /></label>
        <div className="grid grid-cols-3 gap-3">
          <label className="text-sm">Début<input name="startTime" type="time" required defaultValue={slot.startTime} className={FIELD} /></label>
          <label className="text-sm">Fin<input name="endTime" type="time" required defaultValue={slot.endTime} className={FIELD} /></label>
          <label className="text-sm">Personnes<input name="requiredCount" type="number" min={1} max={20} required defaultValue={slot.requiredCount} className={FIELD} /></label>
        </div>
        <fieldset>
          <legend className="text-sm font-semibold">Jours fermés chaque semaine</legend>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"].map((day, index) => (
              <label key={day} className="flex min-h-9 items-center gap-1.5 text-sm">
                <input type="checkbox" name="closedDays" value={index + 1} defaultChecked={slot.closedDays.includes(index + 1)} className="h-5 w-5" />{day}
              </label>
            ))}
          </div>
        </fieldset>
        <Button type="submit" className="h-11 w-full" disabled={pending}>Enregistrer</Button>
        {slot.id && <Button type="button" variant="outline" className="h-11 w-full" disabled={pending} onClick={onArchive}>Archiver ce poste</Button>}
      </form>
    </Dialog>
  );
}

export function DuplicateDialog({ sourceWeek, defaultStart, defaultEnd, pending, onDuplicate, onClose }: {
  sourceWeek: string;
  defaultStart: string;
  defaultEnd: string;
  pending: boolean;
  onDuplicate: (start: string, end: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      isOpen
      onClose={onClose}
      title="Dupliquer cette semaine"
      description={`La semaine du ${format(new Date(`${sourceWeek}T12:00:00`), "d MMMM", { locale: fr })} est recopiée en brouillon sur la période choisie. Les cases déjà pourvues ne changent pas.`}
    >
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        onDuplicate(String(data.get("start")), String(data.get("end")));
      }}>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm">Du<input name="start" type="date" required defaultValue={defaultStart} className={FIELD} /></label>
          <label className="text-sm">Au<input name="end" type="date" required defaultValue={defaultEnd} className={FIELD} /></label>
        </div>
        <Button type="submit" className="h-11 w-full" disabled={pending}>{pending ? "Duplication en cours…" : "Dupliquer"}</Button>
      </form>
    </Dialog>
  );
}
