"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { PlanningFollowUp } from "@/lib/manager-tasks";
import { ClockingReviewList, type DiscrepancyItem } from "./clocking-review-list";
import { LeaveArbitration, type PendingLeaveItem } from "./leave-arbitration";
import { SwapArbitrationList, type PendingSwapItem } from "./swap-arbitration-list";

interface TasksViewProps {
  discrepancies: DiscrepancyItem[];
  swaps: PendingSwapItem[];
  leaves: PendingLeaveItem[];
  followUp: PlanningFollowUp;
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
        {title}<span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function WeekLink({ week, children }: { week: string; children: ReactNode }) {
  return <Link href={`/manager/planning?week=${week}`} className="font-semibold text-blue-700 underline">{children}</Link>;
}

const weekLabel = (week: string) => `${week.slice(8, 10)}/${week.slice(5, 7)}`;

/** Un seul écran : d'abord ce qui attend une décision, ensuite ce qui reste à organiser. */
export function TasksView({ discrepancies, swaps, leaves, followUp }: TasksViewProps) {
  const decisions = discrepancies.length + swaps.length + leaves.length;
  const { drafts, openPlaces, waitingAgreements, unsigned, refusals } = followUp;
  const openWeeks = [...new Set(openPlaces.map((place) => place.week))];
  const hasFollowUp = drafts.length + openPlaces.length + waitingAgreements.length + unsigned.length + refusals.length > 0;

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-black tracking-tight text-slate-900">À traiter</h1>
        <p className="text-sm text-slate-600">
          {decisions ? `${decisions} décision${decisions > 1 ? "s" : ""} à prendre.` : "Aucune décision en attente."}
        </p>
      </div>

      <Section title="Pointages à vérifier" count={discrepancies.length}><ClockingReviewList items={discrepancies} /></Section>
      <Section title="Demandes de congés" count={leaves.length}><LeaveArbitration leaves={leaves} /></Section>
      <Section title="Échanges à valider" count={swaps.length}><SwapArbitrationList swaps={swaps} /></Section>

      {hasFollowUp && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900">Planning à suivre</h2>
          <ul className="divide-y rounded-xl border border-slate-200 bg-white text-sm text-slate-800">
            {drafts.map(({ week, count }) => (
              <li key={`draft-${week}`} className="p-4">
                <WeekLink week={week}>Semaine du {weekLabel(week)}</WeekLink> : {count} service{count > 1 ? "s" : ""} en brouillon, à publier.
              </li>
            ))}
            {openWeeks.map((week) => (
              <li key={`open-${week}`} className="p-4">
                <WeekLink week={week}>Semaine du {weekLabel(week)}</WeekLink>, à pourvoir :{" "}
                {openPlaces.filter((place) => place.week === week).map((place) =>
                  `${place.slotName} ${place.label}${place.missing > 1 ? ` (${place.missing} personnes)` : ""}`).join(" ; ")}
              </li>
            ))}
            {waitingAgreements.map((item) => (
              <li key={`${item.name}-${item.label}`} className="p-4">
                <strong>{item.name}</strong> doit donner son accord : <WeekLink week={item.week}>{item.label}</WeekLink>.
              </li>
            ))}
            {unsigned.length > 0 && (
              <li className="p-4">
                Planning pas encore signé : {unsigned.map((person) => `${person.name} (${person.count} service${person.count > 1 ? "s" : ""})`).join(", ")}.
              </li>
            )}
            {refusals.map((refusal) => (
              <li key={refusal.id} className="p-4">
                <strong>{refusal.employee}</strong> a refusé {refusal.refused}.{" "}
                {refusal.restored ? `Ancien horaire rétabli : ${refusal.restored}.` : "Le service est retiré du planning."}
                {refusal.comment && ` Commentaire : « ${refusal.comment} »`}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!decisions && !hasFollowUp && (
        <p className="rounded-xl border border-slate-200 bg-white p-10 text-center text-slate-600">Tout est à jour.</p>
      )}
    </div>
  );
}
