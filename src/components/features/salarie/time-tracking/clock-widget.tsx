"use client";

import React, { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ClockOutDiscrepancyModal } from "./clock-out-discrepancy-modal";
import { clockIn, clockOut } from "@/actions/time-actions";
import { roundClockOutTime } from "@/lib/hcr-rules";
import { appDayKey, formatAppDay, formatAppTime } from "@/lib/time-utils";

export interface ClockWidgetProps {
  /** Pointage en cours, avec la fin prévue au planning (null si aucun service n'était prévu). */
  activeEntry?: { id: string; clockInTime: Date; plannedEnd: Date | null } | null;
  /** Service que le prochain appui sur « Commencer » pointera. */
  shiftToClock?: { startTime: Date; endTime: Date } | null;
  /** Prise de poste restée sans fin : le manager doit la régulariser. */
  forgottenClockIn?: Date | null;
}

/**
 * Pointage. Le serveur décide seul du service concerné, de l'heure et de l'écart éventuel :
 * ce composant ne fait qu'afficher et demander le motif quand le serveur l'exige.
 */
export function ClockWidget({ activeEntry, shiftToClock, forgottenClockIn }: ClockWidgetProps) {
  // L'heure n'est connue qu'après le montage, pour ne pas différer du rendu serveur.
  const [currentTime, setCurrentTime] = useState<Date | null>(null);
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [reasonAskedAt, setReasonAskedAt] = useState<Date | null>(null);

  useEffect(() => {
    setCurrentTime(new Date());
    const interval = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  const handleClockIn = () => {
    setMessage(null);
    startTransition(async () => {
      const result = await clockIn();
      setMessage(result.success
        ? { ok: true, text: "Début de service enregistré." }
        : { ok: false, text: result.error });
    });
  };

  const handleClockOut = (discrepancyReason?: string) => {
    if (!activeEntry) return;
    setMessage(null);
    startTransition(async () => {
      const result = await clockOut({ timeEntryId: activeEntry.id, discrepancyReason });
      if (!result.success && result.code === "REASON_REQUIRED") {
        setReasonAskedAt(new Date());
        return;
      }
      setReasonAskedAt(null);
      setMessage(result.success
        ? { ok: true, text: "Fin de service enregistrée." }
        : { ok: false, text: result.error });
    });
  };

  const startedToday = activeEntry && currentTime && appDayKey(activeEntry.clockInTime) === appDayKey(currentTime);

  return (
    <div className="bg-white rounded-2xl p-5 border border-gray-200 shadow-sm flex flex-col gap-4 print:hidden">
      <div className="flex items-center justify-between border-b border-gray-100 pb-3">
        <div className="flex items-center gap-2">
          <span className={`h-3 w-3 rounded-full ${activeEntry ? "bg-emerald-500" : "bg-blue-600"}`} />
          <span className="text-xs font-bold uppercase tracking-wider text-gray-500">
            {activeEntry ? "Service en cours" : "Prêt à pointer"}
          </span>
        </div>
        <span className="text-xl font-mono font-bold text-gray-900">
          {currentTime ? formatAppTime(currentTime) : "--:--"}
        </span>
      </div>

      {forgottenClockIn && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Fin de service oubliée le {formatAppDay(forgottenClockIn)} (début à {formatAppTime(forgottenClockIn)}).
          Votre manager va la régulariser.
        </p>
      )}

      {activeEntry ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          Commencé {startedToday ? "" : `${formatAppDay(activeEntry.clockInTime)} `}à{" "}
          <strong>{formatAppTime(activeEntry.clockInTime)}</strong>
          {activeEntry.plannedEnd
            ? <> · fin prévue à <strong>{formatAppTime(activeEntry.plannedEnd)}</strong></>
            : " · service non prévu au planning"}
        </div>
      ) : (
        <div className="rounded-xl bg-gray-50 p-3 text-sm text-gray-700">
          {shiftToClock
            ? <>Service prévu : <strong>{formatAppTime(shiftToClock.startTime)} - {formatAppTime(shiftToClock.endTime)}</strong></>
            : "Aucun service à pointer maintenant. Si vous travaillez quand même, pointez : votre manager validera ces heures."}
        </div>
      )}

      {message && (
        <p role="status" className={`rounded-lg border p-2.5 text-sm font-semibold ${message.ok ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
          {message.text}
        </p>
      )}

      {activeEntry ? (
        <Button
          size="xl"
          variant="danger"
          onClick={() => handleClockOut()}
          disabled={isPending}
          className="bg-rose-600 hover:bg-rose-700 text-white shadow-md active:bg-rose-800"
        >
          {isPending ? "Enregistrement..." : "Terminer mon service"}
        </Button>
      ) : (
        <Button
          size="xl"
          variant="success"
          onClick={handleClockIn}
          disabled={isPending}
          className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-md active:bg-emerald-800"
        >
          {isPending ? "Enregistrement..." : shiftToClock ? "Commencer mon service" : "Commencer hors planning"}
        </Button>
      )}

      {reasonAskedAt && activeEntry && (
        <ClockOutDiscrepancyModal
          isOpen
          onClose={() => setReasonAskedAt(null)}
          onConfirm={handleClockOut}
          startTime={activeEntry.clockInTime}
          rawTime={reasonAskedAt}
          roundedTime={roundClockOutTime(reasonAskedAt)}
          scheduledEndTime={activeEntry.plannedEnd ?? undefined}
          isLoading={isPending}
        />
      )}
    </div>
  );
}
