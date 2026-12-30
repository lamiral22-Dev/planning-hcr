import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { dateKey, type PlanningCell, type RestaurantLeave, type RestaurantShift, type RestaurantSlot } from "./planning-types";
import { ShiftChip, StaffingBadge } from "./shift-chip";
import { LeaveList } from "./week-grid";

interface Props {
  days: Date[];
  selectedKey: string;
  onSelectDay: (key: string) => void;
  slots: RestaurantSlot[];
  cellFor: (slot: RestaurantSlot, day: Date) => PlanningCell;
  leaves: RestaurantLeave[];
  onOpenCell: (slot: RestaurantSlot, day: Date) => void;
  onOpenShift: (shift: RestaurantShift) => void;
  onEditSlot: (slot: RestaurantSlot) => void;
  onAddSlot: () => void;
}

/** Un jour à la fois, pour le téléphone : sept colonnes n'y seraient pas lisibles. */
export function DayView({ days, selectedKey, onSelectDay, slots, cellFor, leaves, onOpenCell, onOpenShift, onEditSlot, onAddSlot }: Props) {
  const day = days.find((item) => dateKey(item) === selectedKey) ?? days[0];
  const isIncomplete = (item: Date) => slots.some((slot) => {
    const cell = cellFor(slot, item);
    return !cell.closed && cell.people.length < slot.requiredCount;
  });

  return (
    <div className="space-y-3">
      <div role="group" aria-label="Jour affiché" className="grid grid-cols-7 gap-1">
        {days.map((item) => {
          const active = item === day;
          return (
            <button
              key={dateKey(item)}
              type="button"
              aria-pressed={active}
              aria-label={`${format(item, "EEEE d MMMM", { locale: fr })}${isIncomplete(item) ? ", à compléter" : ""}`}
              onClick={() => onSelectDay(dateKey(item))}
              className={`flex min-h-14 flex-col items-center justify-center rounded-lg border text-sm font-semibold ${active ? "border-blue-700 bg-blue-700 text-white" : "border-slate-200 bg-white text-slate-800"}`}
            >
              <span className="text-xs capitalize">{format(item, "EEEEE", { locale: fr })}</span>
              <span>{format(item, "d")}</span>
              <span aria-hidden className={`mt-0.5 h-1.5 w-1.5 rounded-full ${isIncomplete(item) ? "bg-rose-500" : "bg-transparent"}`} />
            </button>
          );
        })}
      </div>
      <h2 className="text-lg font-bold first-letter:uppercase">{format(day, "EEEE d MMMM", { locale: fr })}</h2>
      <LeaveList leaves={leaves} day={day} />
      {slots.map((slot) => {
        const cell = cellFor(slot, day);
        return (
          <section key={slot.id} className={`space-y-2 rounded-xl border p-3 ${cell.closed ? "bg-slate-100" : "bg-white"}`}>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-slate-900">{slot.name}</h3>
                <p className="text-sm text-slate-600">{slot.startTime}–{slot.endTime}</p>
              </div>
              <button type="button" className="min-h-11 px-2 text-sm font-medium text-blue-700 underline" onClick={() => onEditSlot(slot)}>Modifier</button>
            </div>
            <div className="space-y-2 text-sm">
              {cell.people.map((person) => <ShiftChip key={person.shift.id} person={person} onOpen={() => onOpenShift(person.shift)} />)}
            </div>
            <StaffingBadge cell={cell} />
            <Button variant="outline" className="h-11 w-full" onClick={() => onOpenCell(slot, day)}>
              {cell.closed ? "Fermé · rouvrir" : "+ Ajouter quelqu'un"}
            </Button>
          </section>
        );
      })}
      <Button variant="outline" className="h-11 w-full" onClick={onAddSlot}>+ Ajouter un poste</Button>
    </div>
  );
}
