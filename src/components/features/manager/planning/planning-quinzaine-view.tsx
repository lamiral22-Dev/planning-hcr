"use client";

import { useState } from "react";
import { addDays, format, startOfWeek } from "date-fns";
import { fr } from "date-fns/locale";
import { PlanningGridTable, type PlanningEmployee, type PlanningLeave, type PlanningShift } from "./planning-grid-table";
import { Button } from "@/components/ui/button";
import { toAppTime } from "@/lib/time-utils";

interface PlanningQuinzaineViewProps {
  shifts: PlanningShift[];
  employees: PlanningEmployee[];
  leaves?: PlanningLeave[];
}

/** Planning par salarié sur deux semaines, en consultation. Les modifications se font sur la grille du restaurant. */
export function PlanningQuinzaineView({ shifts, employees, leaves = [] }: PlanningQuinzaineViewProps) {
  const [startDate, setStartDate] = useState(() => startOfWeek(toAppTime(new Date()), { weekStartsOn: 1 }));
  const days = Array.from({ length: 14 }, (_, index) => addDays(startDate, index));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-slate-900">Planning par salarié</h1>
          <p className="text-sm text-slate-500">
            Période du {format(startDate, "dd MMMM yyyy", { locale: fr })} au {format(days[13], "dd MMMM yyyy", { locale: fr })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button variant="outline" onClick={() => setStartDate(addDays(startDate, -14))}>← Quinzaine précédente</Button>
          <Button variant="outline" onClick={() => setStartDate(addDays(startDate, 14))}>Quinzaine suivante →</Button>
          <Button variant="outline" onClick={() => window.print()}>Imprimer / PDF</Button>
        </div>
      </div>

      {employees.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
          Aucun salarié enregistré dans l&apos;établissement.
        </div>
      ) : (
        <PlanningGridTable days={days} employees={employees} shifts={shifts} leaves={leaves} />
      )}
    </div>
  );
}
