"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { kioskClock, kioskIdentify } from "@/actions/kiosk-actions";
import { PinPad } from "./pin-pad";
import type { ClockingStatus } from "@/lib/clocking-service";
import { formatAppTime, toAppTime } from "@/lib/time-utils";

export interface KioskPerson {
  id: string;
  name: string;
  workingSince: string | null;
  todayShifts: string[];
}

type Step =
  | { name: "people" }
  | { name: "pin"; person: KioskPerson }
  | { name: "ready"; person: KioskPerson; pin: string; status: ClockingStatus }
  | { name: "reason"; person: KioskPerson; pin: string; status: ClockingStatus }
  | { name: "done"; person: KioskPerson; started: boolean; time: Date; needsReview: boolean };

const QUICK_REASONS = ["Coup de feu", "Nettoyage ou fermeture", "Départ avancé, vu avec le manager", "Arrivée en retard", "Remplacement"];
const IDLE_SECONDS = { people: 0, pin: 20, ready: 30, reason: 90, done: 6 } as const;
const OFFLINE = "Pas de connexion : rien n'a été enregistré. Vérifiez le Wi-Fi puis réessayez.";
const bigButton = "min-h-20 rounded-2xl px-6 text-2xl font-bold text-white disabled:opacity-60";

export function KioskView({ people }: { people: KioskPerson[] }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ name: "people" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [activity, setActivity] = useState(0);
  // Connue après le montage seulement, pour ne pas différer du rendu serveur.
  const [now, setNow] = useState<Date | null>(null);

  const goHome = useCallback(() => {
    setStep({ name: "people" });
    setError(null);
    setReason("");
  }, []);

  useEffect(() => {
    setNow(new Date());
    const clock = setInterval(() => setNow(new Date()), 1000);
    // La tablette reste allumée toute la journée : on relit régulièrement les services et les présences.
    const refresh = setInterval(() => router.refresh(), 60_000);
    return () => { clearInterval(clock); clearInterval(refresh); };
  }, [router]);

  // Retour à l'accueil après un temps d'inactivité : personne ne doit rester identifié.
  useEffect(() => {
    const seconds = IDLE_SECONDS[step.name];
    if (!seconds || busy) return;
    const timer = setTimeout(goHome, seconds * 1000);
    return () => clearTimeout(timer);
  }, [step, busy, activity, goHome]);

  const identify = async (person: KioskPerson, pin: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await kioskIdentify({ userId: person.id, pin });
      if (result.success) setStep({ name: "ready", person, pin, status: result.data });
      else setError(result.error);
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  };

  const clock = async (action: "START" | "END", withReason?: string) => {
    if (step.name !== "ready" && step.name !== "reason") return;
    const { person, pin, status } = step;
    setBusy(true);
    setError(null);
    try {
      const result = await kioskClock({ userId: person.id, pin, action, reason: withReason });
      if (result.success) {
        setReason("");
        setStep({ name: "done", person, started: action === "START", time: result.data.time, needsReview: result.data.needsReview });
      } else if (result.code === "REASON_REQUIRED") {
        setStep({ name: "reason", person, pin, status });
      } else {
        setError(result.error);
      }
    } catch {
      setError(OFFLINE);
    } finally {
      setBusy(false);
    }
  };

  const parisNow = now && toAppTime(now);

  return (
    <main
      className="flex min-h-screen select-none flex-col bg-slate-50 p-6 text-slate-900"
      onPointerDown={() => setActivity((value) => value + 1)}
    >
      <header className="flex items-baseline justify-between gap-4">
        <p className="text-xl font-semibold first-letter:uppercase">{parisNow ? format(parisNow, "EEEE d MMMM", { locale: fr }) : ""}</p>
        <p className="text-5xl font-black tabular-nums">{parisNow ? format(parisNow, "HH:mm") : "--:--"}</p>
      </header>

      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center py-6">
        {step.name === "people" && (
          <>
            <h1 className="mb-6 text-3xl font-black">Touchez votre prénom</h1>
            {people.length === 0 && (
              <p className="text-lg text-slate-600">Personne n&apos;a encore de code. Un administrateur peut en créer dans Équipe.</p>
            )}
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {people.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => { setError(null); setStep({ name: "pin", person }); }}
                    className={`flex min-h-32 w-full flex-col justify-center rounded-2xl border-2 p-5 text-left active:bg-slate-100 ${person.workingSince ? "border-emerald-500 bg-emerald-50" : "border-slate-300 bg-white"}`}
                  >
                    <span className="text-2xl font-bold">{person.name}</span>
                    <span className={`mt-1 text-lg ${person.workingSince ? "font-semibold text-emerald-800" : "text-slate-600"}`}>
                      {person.workingSince ? `En service depuis ${person.workingSince}`
                        : person.todayShifts.length ? person.todayShifts.join(" et ") : "Pas de service prévu"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {step.name === "pin" && (
          <div className="mx-auto w-full max-w-sm">
            <h1 className="text-center text-3xl font-black">{step.person.name}</h1>
            <p className="mb-4 text-center text-lg text-slate-600">Tapez votre code</p>
            <PinPad key={step.person.id} disabled={busy} error={error} onComplete={(pin) => identify(step.person, pin)} />
          </div>
        )}

        {step.name === "ready" && (
          <div className="mx-auto flex w-full max-w-xl flex-col gap-5 text-center">
            <h1 className="text-3xl font-black">Bonjour {step.person.name}</h1>
            <p className="text-xl text-slate-700">
              {step.status.active
                ? <>Service commencé à <strong>{formatAppTime(step.status.active.clockInTime)}</strong>
                    {step.status.active.plannedEnd ? <>, fin prévue à <strong>{formatAppTime(step.status.active.plannedEnd)}</strong></> : ", non prévu au planning"}</>
                : step.status.shiftToClock
                  ? <>Service prévu : <strong>{formatAppTime(step.status.shiftToClock.startTime)} - {formatAppTime(step.status.shiftToClock.endTime)}</strong></>
                  : "Aucun service prévu maintenant. Votre manager validera ces heures."}
            </p>
            {error && <p role="alert" className="rounded-xl bg-rose-100 p-4 text-lg font-semibold text-rose-900">{error}</p>}
            {step.status.active
              ? <button type="button" disabled={busy} onClick={() => clock("END")} className={`${bigButton} bg-rose-700 active:bg-rose-800`}>Terminer mon service</button>
              : <button type="button" disabled={busy} onClick={() => clock("START")} className={`${bigButton} bg-emerald-700 active:bg-emerald-800`}>
                  {step.status.shiftToClock ? "Commencer mon service" : "Commencer hors planning"}
                </button>}
          </div>
        )}

        {step.name === "reason" && (
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
            <h1 className="text-3xl font-black">Pourquoi cet écart avec le planning ?</h1>
            <p className="text-lg text-slate-700">
              Commencé à {step.status.active ? formatAppTime(step.status.active.clockInTime) : "--:--"}
              {step.status.active?.plannedEnd ? `, fin prévue à ${formatAppTime(step.status.active.plannedEnd)}` : ", service non prévu"}.
              {" "}Votre manager verra ce motif.
            </p>
            <div className="flex flex-wrap gap-3">
              {QUICK_REASONS.map((item) => (
                <button key={item} type="button" aria-pressed={reason === item} onClick={() => setReason(item)}
                  className={`min-h-14 rounded-xl border-2 px-4 text-lg font-semibold ${reason === item ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 bg-white"}`}>
                  {item}
                </button>
              ))}
            </div>
            <label className="text-lg font-semibold">Ou écrivez le motif
              <input value={reason} maxLength={1000} onChange={(event) => { setReason(event.target.value); setActivity((value) => value + 1); }}
                className="mt-1 w-full select-text rounded-xl border-2 border-slate-300 bg-white p-4 text-lg font-normal" />
            </label>
            {error && <p role="alert" className="rounded-xl bg-rose-100 p-4 text-lg font-semibold text-rose-900">{error}</p>}
            <button type="button" disabled={busy || !reason.trim()} onClick={() => clock("END", reason.trim())} className={`${bigButton} bg-rose-700 active:bg-rose-800`}>
              Terminer mon service
            </button>
          </div>
        )}

        {step.name === "done" && (
          <div role="status" className="mx-auto flex max-w-xl flex-col items-center gap-3 text-center">
            <h1 className="text-4xl font-black text-emerald-800">{step.started ? "C'est noté, bon service !" : "C'est noté, à bientôt !"}</h1>
            <p className="text-2xl">{step.person.name} : {step.started ? "début" : "fin"} à <strong>{formatAppTime(step.time)}</strong></p>
            {step.needsReview && <p className="text-lg text-slate-700">Ces heures seront vérifiées par votre manager.</p>}
          </div>
        )}
      </div>

      {step.name !== "people" && (
        <button type="button" disabled={busy} onClick={goHome} className="mx-auto min-h-14 rounded-xl border-2 border-slate-300 bg-white px-8 text-lg font-semibold">
          {step.name === "done" ? "Retour à l'accueil" : "Annuler"}
        </button>
      )}
    </main>
  );
}
