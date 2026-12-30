"use client";

import React, { useState, useTransition } from "react";
import { format } from "date-fns";
import { formatAppDay, toAppTime } from "@/lib/time-utils";
import { reviewLeaveRequest } from "@/actions/leave-actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { leavePeriodLabel } from "@/lib/leave-utils";

export type PendingLeaveItem = { id: string; type: string; dayPeriod?: string; employee: string; startDate: string; endDate: string; reason: string | null };
type Conflict = { id: string; startTime: Date; endTime: Date; status: string; planningVersion: number };

function leaveTypeLabel(type: string) {
  return type === "AUTRE_MOTIF" ? "CP autre motif" : type === "REPOS" ? "Repos" : type;
}

export function LeaveArbitration({ leaves }: { leaves: PendingLeaveItem[] }) {
  const [pending, startTransition] = useTransition();
  const [comments, setComments] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState<{ leave: PendingLeaveItem; shifts: Conflict[] } | null>(null);
  const [feedback, setFeedback] = useState("");

  const review = (leave: PendingLeaveItem, approved: boolean, forceReleaseShifts = false) => {
    startTransition(async () => {
      const result = await reviewLeaveRequest({ id: leave.id, approved, forceReleaseShifts, comment: comments[leave.id],
        confirmedShifts: forceReleaseShifts ? conflict?.shifts.map(({ id, planningVersion }) => ({ id, planningVersion })) : undefined });
      if (!result.success) { setFeedback(result.error); return; }
      if (result.data.conflicts.length) {
        setConflict({ leave, shifts: result.data.conflicts });
      } else {
        setConflict(null);
        setFeedback(approved ? "Demande validée." : "Demande refusée.");
      }
    });
  };
  return <div className="divide-y rounded-xl border border-slate-200 bg-white px-4">
    {feedback && <p role="status" className="py-3 text-sm font-semibold">{feedback}</p>}
    {leaves.map((leave) => <div key={leave.id} className="space-y-3 py-4 text-sm">
      <p className="text-base font-bold">{leave.employee} · {leaveTypeLabel(leave.type)}{leavePeriodLabel(leave.dayPeriod)} · {leave.startDate === leave.endDate ? formatAppDay(leave.startDate) : `du ${formatAppDay(leave.startDate)} au ${formatAppDay(leave.endDate)}`}</p>
      {leave.reason && <p className="italic text-slate-700">« {leave.reason} »</p>}
      <label className="block">Commentaire (facultatif)
        <input value={comments[leave.id] ?? ""} onChange={(event) => setComments({ ...comments, [leave.id]: event.target.value })} maxLength={1000} className="mt-1 min-h-11 w-full rounded border border-slate-300 p-2" />
      </label>
      <div className="flex gap-2">
        <Button className="h-11 flex-1 sm:flex-none" disabled={pending} onClick={() => review(leave, true)}>Approuver</Button>
        <Button className="h-11 flex-1 sm:flex-none" variant="outline" disabled={pending} onClick={() => review(leave, false)}>Refuser</Button>
      </div>
    </div>)}
    <Dialog isOpen={Boolean(conflict)} onClose={() => setConflict(null)} title="Des services sont déjà prévus">
      {conflict && <div className="space-y-3">
        <p>Les créneaux ci-dessous seront annulés et libérés immédiatement lors de la validation, sans dérogation liée au délai de prévenance.</p>
        <ul className="list-disc pl-5">{conflict.shifts.map((shift) => <li key={shift.id}>
          {format(toAppTime(new Date(shift.startTime)), "dd/MM/yyyy HH:mm")} – {format(toAppTime(new Date(shift.endTime)), "dd/MM/yyyy HH:mm")}
        </li>)}</ul>
        {feedback && <p role="alert">{feedback}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending} onClick={() => review(conflict.leave, true, true)}>Valider le {leaveTypeLabel(conflict.leave.type)} et libérer les créneaux</Button>
          <Button variant="outline" disabled={pending} onClick={() => review(conflict.leave, false)}>Refuser le {leaveTypeLabel(conflict.leave.type)} et garder les services</Button>
        </div>
      </div>}
    </Dialog>
  </div>;
}
