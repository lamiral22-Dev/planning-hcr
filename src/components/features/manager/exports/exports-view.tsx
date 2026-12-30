"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertBanner } from "@/components/ui/alert-banner";
import { PayrollPeriodSelector } from "./payroll-period-selector";
import { PayrollSummaryCard } from "./payroll-summary-card";
import { Button } from "@/components/ui/button";

interface ExportsViewProps {
  month: number;
  year: number;
  summary: { totalHours: number; totalAbsences: number; totalEmployees: number };
  /** Pointages du mois encore à arbitrer : l'export serait incomplet. */
  pendingCount: number;
}

export function ExportsView({ month, year, summary, pendingCount }: ExportsViewProps) {
  const router = useRouter();
  const goTo = (nextMonth: number, nextYear: number) =>
    router.push(`/manager/paie?month=${nextMonth}&year=${nextYear}`);

  const downloadUrl = `/api/manager/export-paie?month=${month}&year=${year}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-slate-900 tracking-tight">
          Export Paie Conforme HCR
        </h1>
        <p className="text-sm text-slate-500">
          Génération de fichiers CSV (séparateur point-virgule &apos;;&apos;, UTF-8 BOM, 7 colonnes réglementaires).
        </p>
      </div>

      <PayrollPeriodSelector
        month={month}
        year={year}
        onChangeMonth={(value) => goTo(value, year)}
        onChangeYear={(value) => goTo(month, value)}
        onSetCurrentMonth={() => router.push("/manager/paie")}
        onSetPreviousMonth={() => (month === 1 ? goTo(12, year - 1) : goTo(month - 1, year))}
      />

      <PayrollSummaryCard
        month={month}
        year={year}
        totalHours={summary.totalHours}
        totalAbsences={summary.totalAbsences}
        totalEmployees={summary.totalEmployees}
      />

      {pendingCount > 0 && (
        <AlertBanner variant="warning" title="Export incomplet">
          {pendingCount} pointage{pendingCount > 1 ? "s" : ""} de ce mois {pendingCount > 1 ? "restent" : "reste"} à arbitrer.{" "}
          <Link href="/manager/a-traiter" className="font-semibold underline">Les traiter avant d&apos;exporter</Link>
        </AlertBanner>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-6 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Fichier d&apos;export mensuel
          </h3>
          <p className="text-xs text-slate-500">
            Fichier : export-paie-{String(month).padStart(2, "0")}-{year}.csv
          </p>
        </div>

        <a href={downloadUrl} download>
          <Button className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-2">
            📥 Télécharger le CSV Paie Conforme
          </Button>
        </a>
      </div>
    </div>
  );
}
