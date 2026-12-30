import type { PlanningCell, RestaurantShift } from "./planning-types";
import { shiftHours } from "./planning-types";

/** État du service du point de vue du manager : communiqué ? accepté ? signé ? */
function shiftStatus(shift: RestaurantShift): [label: string, className: string] {
  if (shift.status === "BROUILLON") return ["Brouillon", "bg-slate-200 text-slate-800"];
  if (shift.status === "EN_ATTENTE_DEROGATION") return ["Accord attendu", "bg-amber-100 text-amber-900"];
  return shift.acknowledgedAt ? ["Signé", "bg-emerald-100 text-emerald-900"] : ["Publié, non signé", "bg-blue-100 text-blue-900"];
}

/** Une personne prévue sur un poste. Toucher la ligne ouvre le service. */
export function ShiftChip({ person, onOpen }: { person: PlanningCell["people"][number]; onOpen: () => void }) {
  const [label, className] = shiftStatus(person.shift);
  return (
    <button
      type="button"
      onClick={(event) => { event.stopPropagation(); onOpen(); }}
      className="w-full rounded-md border border-slate-200 bg-white p-1.5 text-center hover:border-blue-400 print:border-0 print:p-0"
    >
      <span className="block break-words font-bold text-slate-900">{person.name}</span>
      <span className="block text-[11px] text-slate-600 print:text-sm print:text-black">{shiftHours(person.shift)}</span>
      <span className="mt-0.5 flex flex-wrap justify-center gap-1 print:hidden">
        <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${className}`}>{label}</span>
        {person.alerts.map((alert) => (
          <span key={alert} className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">{alert}</span>
        ))}
      </span>
    </button>
  );
}

/** « 1/2 » tant que le poste n'est pas complet, à l'écran seulement. */
export function StaffingBadge({ cell }: { cell: PlanningCell }) {
  if (cell.closed || cell.people.length === 0 || cell.people.length >= cell.slot.requiredCount) return null;
  return (
    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800 print:hidden">
      {cell.people.length}/{cell.slot.requiredCount} prévu{cell.people.length > 1 ? "s" : ""}
    </span>
  );
}
