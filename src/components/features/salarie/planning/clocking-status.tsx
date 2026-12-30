import { formatAppDay, formatAppTime } from "@/lib/time-utils";

export interface ClockingStatusProps {
  activeSince?: Date | null;
  forgottenClockIn?: Date | null;
}

/** Rappel de l'état du pointage. On pointe sur la tablette du restaurant, jamais depuis le téléphone. */
export function ClockingStatus({ activeSince, forgottenClockIn }: ClockingStatusProps) {
  return (
    <>
      {activeSince && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 print:hidden">
          Service en cours depuis <strong>{formatAppTime(activeSince)}</strong>. Pensez à le terminer sur la tablette.
        </p>
      )}
      {forgottenClockIn && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 print:hidden">
          Fin de service oubliée le {formatAppDay(forgottenClockIn)} (début à {formatAppTime(forgottenClockIn)}).
          Votre manager va la régulariser.
        </p>
      )}
    </>
  );
}
