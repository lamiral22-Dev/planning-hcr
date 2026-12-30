import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { getFrenchPublicHolidays } from "@/lib/french-holidays";
import { leavePeriodLabel } from "@/lib/leave-utils";
import { dateKey, leaveLabel, type PlanningCell, type RestaurantLeave, type RestaurantShift, type RestaurantSlot } from "./planning-types";
import { ShiftChip, StaffingBadge } from "./shift-chip";

interface Props {
  days: Date[];
  slots: RestaurantSlot[];
  cellFor: (slot: RestaurantSlot, day: Date) => PlanningCell;
  leaves: RestaurantLeave[];
  selecting: boolean;
  onDropEmployee: (slot: RestaurantSlot, day: Date, employeeId: string) => void;
  onOpenCell: (slot: RestaurantSlot, day: Date) => void;
  onOpenShift: (shift: RestaurantShift) => void;
  onEditSlot: (slot: RestaurantSlot) => void;
  onAddSlot: () => void;
}

/** Semaine complète, pour l'ordinateur, la tablette et la feuille imprimée. */
export function WeekGrid({ days, slots, cellFor, leaves, selecting, onDropEmployee, onOpenCell, onOpenShift, onEditSlot, onAddSlot }: Props) {
  return (
    <table className="w-full table-fixed border-collapse text-xs print:text-base">
      <colgroup>
        <col className="w-28 lg:w-32" />
        {days.map((day) => <col key={dateKey(day)} />)}
      </colgroup>
      <thead className="bg-slate-50">
        <tr>
          <th className="border p-1 text-center">Poste</th>
          {days.map((day) => (
            <th key={dateKey(day)} className="border px-1 py-2 text-center">
              <div className="capitalize">{format(day, "EEE", { locale: fr })}</div>
              <div className="font-semibold">{format(day, "dd/MM")}</div>
              {getFrenchPublicHolidays(day.getFullYear()).filter((holiday) => holiday.date === dateKey(day)).map((holiday) =>
                <div key={holiday.date} className="text-[10px] font-medium text-amber-700">Férié · {holiday.name}</div>)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {slots.map((slot) => (
          <tr key={slot.id} className="h-20 print:h-auto">
            <th className="border bg-white p-1 text-center break-words">
              <div className="font-bold text-slate-900">{slot.name}</div>
              <div className="font-normal text-slate-600">{slot.startTime}–{slot.endTime}</div>
              <button type="button" className="mt-1 min-h-6 text-[11px] font-medium text-blue-700 underline print:hidden" onClick={() => onEditSlot(slot)}>Modifier le poste</button>
            </th>
            {days.map((day) => {
              const cell = cellFor(slot, day);
              return (
                <td
                  key={dateKey(day)}
                  className={`border p-1 align-middle text-center ${cell.closed ? "bg-slate-100" : selecting ? "cursor-pointer bg-blue-50" : ""}`}
                  onDragOver={(event) => { if (!cell.closed) event.preventDefault(); }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const employeeId = event.dataTransfer.getData("text/plain");
                    if (!cell.closed && employeeId) onDropEmployee(slot, day, employeeId);
                  }}
                >
                  <div className="flex flex-col items-center gap-1">
                    {cell.people.map((person) => <ShiftChip key={person.shift.id} person={person} onOpen={() => onOpenShift(person.shift)} />)}
                    <StaffingBadge cell={cell} />
                    <button
                      type="button"
                      aria-label={cell.closed
                        ? `${slot.name} fermé le ${format(day, "dd/MM")}`
                        : `Ajouter quelqu'un : ${slot.name} le ${format(day, "dd/MM")}`}
                      onClick={() => onOpenCell(slot, day)}
                      className={cell.closed
                        ? "min-h-10 w-full text-[11px] font-semibold text-slate-500"
                        : `w-full rounded-md font-semibold text-blue-700 hover:bg-blue-50 print:hidden ${cell.people.length ? "min-h-7" : "min-h-12 border border-dashed border-slate-300"}`}
                    >
                      {cell.closed ? "Fermé" : selecting ? "Placer ici" : "+"}
                    </button>
                  </div>
                </td>
              );
            })}
          </tr>
        ))}
        {/* Les absences sont personnelles : elles ne figurent pas sur la feuille affichée. */}
        <tr className="print:hidden">
          <th className="border bg-slate-50 p-2">Absences</th>
          {days.map((day) => (
            <td key={dateKey(day)} className="border bg-slate-50 p-1 align-top">
              <LeaveList leaves={leaves} day={day} />
            </td>
          ))}
        </tr>
        <tr className="print:hidden">
          <td colSpan={days.length + 1} className="border bg-white p-2">
            <Button variant="outline" onClick={onAddSlot}>+ Ajouter un poste</Button>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export function LeaveList({ leaves, day }: { leaves: RestaurantLeave[]; day: Date }) {
  const key = dateKey(day);
  return leaves.filter((leave) => leave.startDate <= key && leave.endDate >= key).map((leave) => (
    <div key={leave.id} className={`mb-1 rounded p-1 text-xs font-semibold ${leave.status === "APPROUVE" ? "bg-emerald-100 text-emerald-900" : "bg-orange-100 text-orange-900"}`}>
      {leave.name} · {leaveLabel(leave)}{leavePeriodLabel(leave.dayPeriod)}{leave.status === "EN_ATTENTE" ? " (demandé)" : ""}
    </div>
  ));
}
