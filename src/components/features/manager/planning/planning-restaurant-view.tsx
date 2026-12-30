"use client";

import { useMemo, useState, useTransition } from "react";
import { addDays, addWeeks, format, getISOWeek, parse, startOfWeek } from "date-fns";
import { fr } from "date-fns/locale";
import { useRouter } from "next/navigation";
import { archiveRestaurantSlot, assignRestaurantSlot, duplicateRestaurantWeek, saveRestaurantSlot, toggleRestaurantClosure } from "@/actions/restaurant-planning-actions";
import { deleteShift, publishQuinzaine, updateShift } from "@/actions/shift-actions";
import { calculateWeeklyHours, dailyRestViolationShiftIds, HCR_RULES } from "@/lib/hcr-rules";
import { calculateRestaurantRecap } from "@/lib/restaurant-recap";
import { appDayKey, formatAppDay, fromAppTime, shiftDatesForDay, toAppTime } from "@/lib/time-utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { leaveDate, overlapsLeave } from "@/lib/leave-utils";
import { DayView } from "./day-view";
import { HoursRecap } from "./hours-recap";
import { CellDialog, DuplicateDialog, ShiftDialog, SlotDialog } from "./planning-dialogs";
import {
  dateKey, formatHours, shiftHours,
  type EmployeeHours, type PlanningCell, type RestaurantClosure, type RestaurantEmployee, type RestaurantLeave, type RestaurantShift, type RestaurantSlot,
} from "./planning-types";
import { WeekGrid } from "./week-grid";

interface Props {
  weekStart: string;
  employees: RestaurantEmployee[];
  slots: RestaurantSlot[];
  shifts: RestaurantShift[];
  closures: RestaurantClosure[];
  leaves?: RestaurantLeave[];
}

type Assignment = { slot: RestaurantSlot; day: Date; employeeId: string; replaceShiftId?: string };
type OpenDialog =
  | { type: "cell"; slotId: string; day: Date }
  | { type: "shift"; shiftId: string }
  | { type: "slot"; slot: RestaurantSlot }
  | { type: "duplicate" }
  | { type: "leave"; assignment: Assignment };

const NEW_SLOT: RestaurantSlot = { id: "", name: "", startTime: "11:00", endTime: "15:00", closedDays: [], requiredCount: 1 };

export function PlanningRestaurantView({ weekStart, employees, slots, shifts, closures, leaves = [] }: Props) {
  const router = useRouter();
  const monday = useMemo(() => parse(weekStart, "yyyy-MM-dd", new Date()), [weekStart]);
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(monday, index)), [monday]);
  const [selectedEmployee, setSelectedEmployee] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState(() => dateKey(toAppTime(new Date())));
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [pending, startTransition] = useTransition();

  const employeeById = useMemo(() => new Map(employees.map((employee) => [employee.id, employee])), [employees]);
  const nameOf = (userId: string) => employeeById.get(userId)?.name ?? "Salarié inactif";

  // Services et alertes, calculés une fois par changement de données
  const { weekShifts, hours, cells } = useMemo(() => {
    const byEmployee = new Map<string, (RestaurantShift & { start: Date; end: Date })[]>();
    for (const shift of shifts) {
      const entry = { ...shift, start: new Date(shift.startTime), end: new Date(shift.endTime) };
      byEmployee.set(shift.userId, [...(byEmployee.get(shift.userId) ?? []), entry]);
    }
    const alerts = new Map<string, string[]>();
    const hours = new Map<string, EmployeeHours>();
    const weekEnd = dateKey(addDays(monday, 6));
    for (const [userId, own] of byEmployee) {
      const intervals = own.map((shift) => ({ id: shift.id, startTime: shift.start, endTime: shift.end }));
      const shortRest = dailyRestViolationShiftIds(intervals);
      const overWeek = calculateWeeklyHours(intervals, fromAppTime(monday)) > HCR_RULES.MAX_WEEKLY_HOURS;
      for (const shift of own) {
        alerts.set(shift.id, [
          ...(shift.pendingReplacements.length ? ["Remplacement : accord attendu"] : []),
          ...(shortRest.has(shift.id) ? ["Repos < 11 h"] : []),
          ...(overWeek ? ["> 48 h/sem."] : []),
        ]);
      }
      const recap = calculateRestaurantRecap(intervals, fromAppTime(monday));
      hours.set(userId, { weekly: recap.weeklyHours, monthly: recap.monthlyHours, onLeave: false });
    }
    for (const leave of leaves) {
      if (leave.status !== "APPROUVE" || leave.startDate > weekEnd || leave.endDate < weekStart) continue;
      hours.set(leave.userId, { ...(hours.get(leave.userId) ?? { weekly: 0, monthly: 0 }), onLeave: true });
    }
    const names = new Map(employees.map((employee) => [employee.id, employee.name]));
    const cells = new Map<string, PlanningCell["people"]>();
    for (const shift of shifts) {
      if (!shift.slotId) continue;
      const key = `${shift.slotId}:${appDayKey(shift.startTime)}`;
      cells.set(key, [...(cells.get(key) ?? []), { shift, name: names.get(shift.userId) ?? "Salarié inactif", alerts: alerts.get(shift.id) ?? [] }]);
    }
    // Ordre stable d'un affichage à l'autre
    for (const people of cells.values()) {
      people.sort((a, b) => a.shift.startTime.localeCompare(b.shift.startTime) || a.name.localeCompare(b.name, "fr"));
    }
    const weekShifts = shifts.filter((shift) => {
      const day = appDayKey(shift.startTime);
      return day >= weekStart && day <= weekEnd;
    });
    return { weekShifts, hours, cells };
  }, [employees, leaves, monday, shifts, weekStart]);

  const closureByCell = useMemo(() =>
    new Map(closures.map((closure) => [`${closure.slotId}:${closure.date}`, closure.closed])), [closures]);
  const cellFor = (slot: RestaurantSlot, day: Date): PlanningCell => {
    const key = `${slot.id}:${dateKey(day)}`;
    return {
      slot, day,
      closed: closureByCell.get(key) ?? slot.closedDays.includes(((day.getDay() + 6) % 7) + 1),
      people: cells.get(key) ?? [],
    };
  };

  const missingCount = days.reduce((total, day) => total + slots.reduce((sum, slot) => {
    const cell = cellFor(slot, day);
    return sum + (cell.closed ? 0 : Math.max(0, slot.requiredCount - cell.people.length));
  }, 0), 0);
  const draftCount = weekShifts.filter((shift) => shift.status === "BROUILLON").length;
  const waitingNames = [...new Set(weekShifts.filter((shift) => shift.status === "EN_ATTENTE_DEROGATION").map((shift) => nameOf(shift.userId)))];
  const unsignedNames = [...new Set(weekShifts
    .filter((shift) => shift.status === "PUBLIE" && !shift.acknowledgedAt && new Date(shift.endTime) > new Date())
    .map((shift) => nameOf(shift.userId)))];
  const orphanShifts = weekShifts.filter((shift) => !slots.some((slot) => slot.id === shift.slotId));

  const goToWeek = (week: Date) => {
    setSelectedDay(dateKey(week));
    router.push(`/manager/planning?week=${dateKey(week)}`);
  };

  /** Lance une action, affiche son résultat et ferme la fenêtre si elle a réussi. */
  const run = <T,>(action: () => Promise<{ success: true; data: T } | { success: false; error: string }>, message: (data: T) => string) => {
    startTransition(async () => {
      const result = await action();
      setFeedback(result.success ? { ok: true, text: message(result.data) } : { ok: false, text: result.error });
      if (result.success) setDialog(null);
    });
  };

  const assign = (assignment: Assignment, forceOverrideLeave = false) => {
    const { slot, day, employeeId, replaceShiftId } = assignment;
    const times = shiftDatesForDay(dateKey(day), slot.startTime, slot.endTime);
    if (!forceOverrideLeave && !replaceShiftId && leaves.some((leave) => leave.status === "APPROUVE" && leave.userId === employeeId &&
      overlapsLeave({ ...leave, startDate: leaveDate(leave.startDate), endDate: leaveDate(leave.endDate) }, times.startTime, times.endTime))) {
      setFeedback(null);
      setDialog({ type: "leave", assignment });
      return;
    }
    run(
      () => assignRestaurantSlot({ slotId: slot.id, userId: employeeId, date: dateKey(day), replaceShiftId, forceOverrideLeave }),
      (data) => "pending" in data
        ? "Remplacement demandé : la personne actuellement prévue doit donner son accord."
        : `${nameOf(employeeId)} : ${slot.name}, ${format(day, "EEEE d MMMM", { locale: fr })}. En brouillon jusqu'à la publication.`,
    );
  };

  const openCell = (slot: RestaurantSlot, day: Date) => {
    if (selectedEmployee && !cellFor(slot, day).closed) assign({ slot, day, employeeId: selectedEmployee });
    else { setFeedback(null); setDialog({ type: "cell", slotId: slot.id, day }); }
  };
  const openShift = (shift: RestaurantShift) => { setFeedback(null); setDialog({ type: "shift", shiftId: shift.id }); };
  const editSlot = (slot: RestaurantSlot) => { setFeedback(null); setDialog({ type: "slot", slot }); };

  const publishWeek = () => run(
    () => publishQuinzaine(fromAppTime(monday), new Date(fromAppTime(addDays(monday, 7)).getTime() - 1)),
    (data) => {
      const { publishedCount, derogationCount } = data as { publishedCount: number; derogationCount: number };
      return `Semaine publiée : ${publishedCount} service${publishedCount > 1 ? "s" : ""} communiqué${publishedCount > 1 ? "s" : ""}` +
        (derogationCount ? `, ${derogationCount} accord${derogationCount > 1 ? "s" : ""} à recevoir (moins de 8 jours de délai).` : ".");
    },
  );

  // La feuille affichée au restaurant doit correspondre à ce que les salariés ont reçu.
  const printWeek = () => {
    if (draftCount > 0) setFeedback({ ok: false, text: `Publiez d'abord la semaine : ${draftCount} brouillon${draftCount > 1 ? "s ne sont pas communiqués" : " n'est pas communiqué"} aux salariés.` });
    else window.print();
  };

  const slotName = (slotId: string | null) => slots.find((slot) => slot.id === slotId)?.name ?? "Poste archivé";
  const openedShift = dialog?.type === "shift" ? shifts.find((shift) => shift.id === dialog.shiftId) : undefined;
  const openedSlot = dialog?.type === "cell" ? slots.find((slot) => slot.id === dialog.slotId) : undefined;
  const weekLabel = `Semaine ${getISOWeek(monday)}`;
  const weekRange = `${format(monday, "d MMM", { locale: fr })} au ${format(days[6], "d MMM yyyy", { locale: fr })}`;
  const sharedProps = { days, slots, cellFor, leaves, onOpenCell: openCell, onOpenShift: openShift, onEditSlot: editSlot, onAddSlot: () => editSlot(NEW_SLOT) };

  return (
    <div className="space-y-4">
      <header className="space-y-3">
        <h1 className="text-2xl font-black tracking-tight text-slate-900">Planning du restaurant</h1>
        <p className="hidden text-lg font-bold print:block">{weekLabel} · {weekRange}</p>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div className="flex w-full items-center justify-between gap-2 sm:w-auto">
            <Button variant="outline" className="h-11" aria-label="Semaine précédente" onClick={() => goToWeek(addWeeks(monday, -1))}>←</Button>
            <span className="text-center text-sm font-semibold">{weekLabel}<span className="block font-normal text-slate-600">{weekRange}</span></span>
            <Button variant="outline" className="h-11" aria-label="Semaine suivante" onClick={() => goToWeek(addWeeks(monday, 1))}>→</Button>
          </div>
          <Button variant="outline" className="h-11" onClick={() => {
            const today = toAppTime(new Date());
            goToWeek(startOfWeek(today, { weekStartsOn: 1 }));
            setSelectedDay(dateKey(today));
          }}>Aujourd&apos;hui</Button>
          <Button className="h-11" disabled={pending || draftCount === 0} onClick={publishWeek}>
            {draftCount ? `Publier la semaine (${draftCount})` : weekShifts.length ? "Semaine publiée" : "Rien à publier"}
          </Button>
          <Button variant="outline" className="h-11" onClick={() => { setFeedback(null); setDialog({ type: "duplicate" }); }}>Dupliquer</Button>
          <Button variant="outline" className="hidden h-11 md:inline-flex" onClick={printWeek}>Imprimer / PDF</Button>
        </div>
      </header>

      <ul className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 print:hidden">
        <li>{missingCount ? <strong className="text-rose-800">{missingCount} place{missingCount > 1 ? "s" : ""} à pourvoir</strong> : "Tous les postes sont pourvus"}</li>
        {draftCount > 0 && <li>{draftCount} brouillon{draftCount > 1 ? "s" : ""} à publier</li>}
        {waitingNames.length > 0 && <li>Accord attendu : <strong>{waitingNames.join(", ")}</strong></li>}
        {unsignedNames.length > 0 && <li>Pas encore signé : <strong>{unsignedNames.join(", ")}</strong></li>}
      </ul>

      {employees.length === 0 && <div className="rounded-lg border bg-white p-6 text-slate-600">Aucun salarié actif à affecter.</div>}
      {slots.length === 0 && <div className="rounded-lg border border-dashed bg-white p-6 text-slate-600">Commencez par ajouter un poste, par exemple « Salle midi », avec le nombre de personnes attendues.</div>}

      <div className="hidden space-y-3 md:block print:hidden">
        <p className="text-sm text-slate-600">
          {selectedEmployee
            ? `Touchez les cases où placer ${nameOf(selectedEmployee)}, puis touchez de nouveau son nom pour finir.`
            : "Touchez « + » dans une case, ou choisissez une personne pour la placer sur plusieurs cases."}
        </p>
        <div className="flex flex-wrap gap-2">
          {employees.map((employee) => (
            <button
              key={employee.id}
              type="button"
              draggable
              aria-pressed={selectedEmployee === employee.id}
              onDragStart={(event) => event.dataTransfer.setData("text/plain", employee.id)}
              onClick={() => setSelectedEmployee((current) => current === employee.id ? null : employee.id)}
              className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${selectedEmployee === employee.id ? "border-blue-700 bg-blue-700 text-white" : "border-blue-200 bg-white text-blue-900"}`}
            >
              {employee.name} <span className="font-normal">{formatHours(hours.get(employee.id)?.weekly ?? 0)} / {formatHours(employee.contractWeeklyHours)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="hidden rounded-lg border bg-white shadow-sm md:block print:block">
        <WeekGrid {...sharedProps} selecting={Boolean(selectedEmployee)} onDropEmployee={(slot, day, employeeId) => assign({ slot, day, employeeId })} />
      </div>
      <div className="md:hidden print:hidden">
        <DayView {...sharedProps} selectedKey={selectedDay} onSelectDay={setSelectedDay} />
      </div>

      {orphanShifts.map((shift) => (
        <div key={shift.id} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm print:hidden">
          Service sans poste actif : {nameOf(shift.userId)}, {formatAppDay(shift.startTime)}, {shiftHours(shift)}{" "}
          <button type="button" className="min-h-9 font-semibold underline" onClick={() => openShift(shift)}>Modifier</button>
        </div>
      ))}

      <HoursRecap employees={employees} hours={hours} weekLabel={weekLabel} monthLabel={format(days[6], "MMMM", { locale: fr })} />

      {dialog?.type === "cell" && openedSlot && (
        <CellDialog
          cell={cellFor(openedSlot, dialog.day)} employees={employees} hours={hours} leaves={leaves} pending={pending}
          onAssign={(employeeId) => assign({ slot: openedSlot, day: dialog.day, employeeId })}
          onToggleClosed={() => run(() => toggleRestaurantClosure(openedSlot.id, dateKey(dialog.day)), ({ closed }) => closed ? "Poste fermé ce jour-là." : "Poste rouvert.")}
          onClose={() => setDialog(null)}
        />
      )}
      {openedShift && (
        <ShiftDialog
          shift={openedShift} name={nameOf(openedShift.userId)} slotName={slotName(openedShift.slotId)} pending={pending}
          candidates={slots.some((slot) => slot.id === openedShift.slotId)
            ? employees.filter((employee) => !shifts.some((shift) => shift.userId === employee.id && shift.slotId === openedShift.slotId && appDayKey(shift.startTime) === appDayKey(openedShift.startTime)))
            : []}
          onSave={(start, end) => run(async () => {
            if (end <= start && !(start > "17:00" && end < "05:00")) return { success: false as const, error: "L'heure de fin doit être après l'heure de début." };
            const times = shiftDatesForDay(appDayKey(openedShift.startTime), start, end);
            return updateShift(openedShift.id, { ...times, userId: openedShift.userId, slotId: openedShift.slotId });
          }, () => "Horaires enregistrés.")}
          onReplace={(employeeId) => assign({
            slot: slots.find((slot) => slot.id === openedShift.slotId)!, day: toAppTime(new Date(openedShift.startTime)), employeeId, replaceShiftId: openedShift.id,
          })}
          onRemove={() => run(() => deleteShift(openedShift.id), () => `${nameOf(openedShift.userId)} est retiré de ce service.`)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "slot" && (
        <SlotDialog
          slot={dialog.slot} pending={pending}
          onSave={(values) => run(() => saveRestaurantSlot(values), () => "Poste enregistré.")}
          onArchive={() => run(() => archiveRestaurantSlot(dialog.slot.id), () => "Poste archivé.")}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "duplicate" && (
        <DuplicateDialog
          sourceWeek={weekStart} defaultStart={dateKey(addDays(monday, 7))} defaultEnd={dateKey(addDays(monday, 34))} pending={pending}
          onDuplicate={(start, end) => run(() => duplicateRestaurantWeek(weekStart, start, end), ({ createdCount, skipped }) => {
            const reasons = Object.entries(skipped).map(([reason, count]) => `${count} ${reason}`).join(", ");
            return `${createdCount} service${createdCount > 1 ? "s" : ""} créé${createdCount > 1 ? "s" : ""} en brouillon.${reasons ? ` Non recopiés : ${reasons}.` : ""}`;
          })}
          onClose={() => setDialog(null)}
        />
      )}
      <Dialog isOpen={dialog?.type === "leave"} onClose={() => setDialog(null)} title="Congé validé sur ce créneau">
        {dialog?.type === "leave" && <div className="space-y-3">
          <p className="text-sm">{nameOf(dialog.assignment.employeeId)} a un congé validé ce jour-là. L&apos;affecter retire ce jour du congé. À moins de 8 jours, le congé reste actif jusqu&apos;à son accord.</p>
          <Button variant="outline" className="h-11 w-full" onClick={() => setDialog(null)}>Garder le congé</Button>
          <Button className="h-11 w-full" disabled={pending} onClick={() => assign(dialog.assignment, true)}>Affecter quand même</Button>
        </div>}
      </Dialog>

      {/* Au-dessus des fenêtres, pour qu'un refus soit toujours vu */}
      {feedback && (
        <div
          role={feedback.ok ? "status" : "alert"}
          className={`!mt-0 fixed inset-x-3 bottom-20 z-[60] mx-auto flex max-w-xl items-start justify-between gap-3 rounded-xl px-4 py-3 text-sm font-medium text-white shadow-lg md:bottom-6 print:hidden ${feedback.ok ? "bg-slate-900" : "bg-red-700"}`}
        >
          <span>{feedback.text}</span>
          <button type="button" aria-label="Fermer le message" className="-my-1 min-h-8 px-1" onClick={() => setFeedback(null)}>✕</button>
        </div>
      )}
    </div>
  );
}
