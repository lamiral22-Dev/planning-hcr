"use client";

import { useState, useTransition } from "react";
import type { QualificationStatus } from "@prisma/client";
import { arbitrateTimeEntry } from "@/actions/time-actions";
import { Button } from "@/components/ui/button";
import { QUALIFICATION_LABELS } from "@/lib/export-utils";
import { appDayKey, appInterval, formatAppDay, formatAppTime } from "@/lib/time-utils";
import { QuickStatusDialog } from "./quick-status-dialog";

export interface DiscrepancyItem {
  id: string;
  /** Absent quand le service n'a pas été pointé du tout. */
  timeEntryId?: string;
  shiftId: string;
  employeeName: string;
  date: string;
  /** null : service non prévu au planning. */
  plannedStart: string | null;
  plannedEnd: string | null;
  rawClockIn?: string | null;
  rawClockOut?: string | null;
  roundedClockOut?: string | null;
  employeeReason?: string | null;
  currentQualification?: QualificationStatus;
}

const QUALIFICATIONS: QualificationStatus[] = ["HEURES_MODIFIEES", "CONFORME", "RETARD", "ABSENT_INJUSTIFIE", "MALADIE", "VACANCES"];
const FIELD = "mt-1 min-h-11 w-full rounded border border-slate-300 p-2 text-sm";

export function ClockingReviewList({ items }: { items: DiscrepancyItem[] }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [unclocked, setUnclocked] = useState<DiscrepancyItem | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const save = (item: DiscrepancyItem, start: string, end: string, qualification: QualificationStatus, reason: string) => {
    if (!reason.trim()) { setError({ id: item.id, text: "Indiquez le motif de la correction." }); return; }
    setError(null);
    startTransition(async () => {
      const { startTime, endTime } = appInterval(appDayKey(item.date), start, end);
      const result = await arbitrateTimeEntry({
        timeEntryId: item.timeEntryId!,
        correctedClockInTime: startTime,
        correctedClockOutTime: endTime,
        qualification,
        arbitrationReason: reason.trim(),
      });
      if (result.success) setEditingId(null);
      else setError({ id: item.id, text: result.error });
    });
  };

  return (
    <>
      <ul className="divide-y rounded-xl border border-slate-200 bg-white">
        {items.map((item) => {
          const planned = item.plannedStart && item.plannedEnd
            ? `${formatAppTime(item.plannedStart)} - ${formatAppTime(item.plannedEnd)}` : "non prévu au planning";
          const clockOut = item.roundedClockOut ?? item.rawClockOut;
          const qualification = item.currentQualification === "RETARD" ? "RETARD" : "HEURES_MODIFIEES";
          return (
            <li key={item.id} className="space-y-3 p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-base font-bold text-slate-900">{item.employeeName} · {formatAppDay(item.date)}</p>
                  <p className="text-slate-700">Prévu : {planned}</p>
                  <p className="font-semibold text-slate-900">
                    {!item.timeEntryId ? "Aucun pointage"
                      : `Pointé : ${formatAppTime(item.rawClockIn!)} - ${clockOut ? formatAppTime(clockOut) : "fin oubliée"}`}
                    {item.timeEntryId && item.currentQualification !== "CONFORME" && item.currentQualification && ` (${QUALIFICATION_LABELS[item.currentQualification]})`}
                  </p>
                  {item.employeeReason && <p className="italic text-slate-700">« {item.employeeReason} »</p>}
                </div>
                {editingId !== item.id && (
                  <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                    {!item.timeEntryId
                      ? <Button className="h-11 flex-1" onClick={() => setUnclocked(item)}>Indiquer ce qui s&apos;est passé</Button>
                      : <>
                          {clockOut && (
                            <Button className="h-11 flex-1 whitespace-nowrap px-3" disabled={pending} onClick={() =>
                              save(item, formatAppTime(item.rawClockIn!), formatAppTime(clockOut), qualification, "Heures pointées acceptées")}>
                              Accepter ces heures
                            </Button>
                          )}
                          <Button className="h-11 flex-1" variant="outline" onClick={() => { setError(null); setEditingId(item.id); }}>Corriger</Button>
                        </>}
                  </div>
                )}
              </div>
              {error?.id === item.id && <p role="alert" className="rounded bg-red-50 p-2 text-red-800">{error.text}</p>}
              {editingId === item.id && (
                <form noValidate className="space-y-3 rounded-lg bg-slate-50 p-3" onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const start = String(data.get("start"));
                  const end = String(data.get("end"));
                  if (!start || !end) { setError({ id: item.id, text: "Indiquez l'heure de début et l'heure de fin." }); return; }
                  save(item, start, end, data.get("qualification") as QualificationStatus, String(data.get("reason")));
                }}>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <label>Début<input name="start" type="time" defaultValue={formatAppTime(item.rawClockIn!)} className={FIELD} /></label>
                    <label>Fin<input name="end" type="time" defaultValue={clockOut ?? item.plannedEnd ? formatAppTime((clockOut ?? item.plannedEnd)!) : ""} className={FIELD} /></label>
                    <label className="col-span-2 sm:col-span-1">Qualification
                      <select name="qualification" defaultValue={qualification} className={FIELD}>
                        {QUALIFICATIONS.map((value) => <option key={value} value={value}>{QUALIFICATION_LABELS[value]}</option>)}
                      </select>
                    </label>
                  </div>
                  <label className="block">Motif, conservé dans le registre<input name="reason" maxLength={500} className={FIELD} /></label>
                  <div className="flex gap-2">
                    <Button type="submit" className="h-11 flex-1" disabled={pending}>Enregistrer</Button>
                    <Button type="button" variant="outline" className="h-11 flex-1" disabled={pending} onClick={() => setEditingId(null)}>Annuler</Button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      {unclocked && (
        <QuickStatusDialog
          isOpen
          onClose={() => setUnclocked(null)}
          shiftId={unclocked.shiftId}
          employeeName={unclocked.employeeName}
          plannedStartTime={unclocked.plannedStart ?? undefined}
          plannedEndTime={unclocked.plannedEnd ?? undefined}
        />
      )}
    </>
  );
}
