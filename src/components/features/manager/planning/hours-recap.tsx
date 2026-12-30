import { formatHours, type EmployeeHours, type RestaurantEmployee } from "./planning-types";

/** Écart entre les heures prévues dans la semaine et le contrat. */
export function contractGap(employee: RestaurantEmployee, hours: EmployeeHours): { label: string; className: string } {
  const gap = hours.weekly - employee.contractWeeklyHours;
  if (Math.abs(gap) < 0.01) return { label: "Au contrat", className: "text-emerald-800" };
  if (gap > 0) return { label: `+ ${formatHours(gap)}`, className: "text-amber-800" };
  return {
    label: `− ${formatHours(gap)}${hours.onLeave ? " (absence validée)" : ""}`,
    className: hours.onLeave ? "text-slate-600" : "text-rose-800",
  };
}

export function HoursRecap({ employees, hours, weekLabel, monthLabel }: { employees: RestaurantEmployee[]; hours: Map<string, EmployeeHours>; weekLabel: string; monthLabel: string }) {
  const days = (value: number) => `${value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} j`;
  return (
    <section className="rounded-lg border bg-white shadow-sm print:hidden">
      <h2 className="border-b p-3 font-bold">Heures prévues et contrat · {weekLabel}</h2>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead><tr className="bg-slate-50 text-xs">
            <th className="p-2 text-left">Salarié</th>
            <th className="p-2 text-right">Prévu</th>
            <th className="p-2 text-right">Contrat</th>
            <th className="p-2 text-right">Écart</th>
            <th className="hidden p-2 text-right md:table-cell">Cumul {monthLabel}</th>
            <th className="hidden p-2 text-right md:table-cell">CP pris</th>
            <th className="hidden p-2 text-right md:table-cell">CP restants</th>
          </tr></thead>
          <tbody>
            {employees.map((employee) => {
              const own = hours.get(employee.id) ?? { weekly: 0, monthly: 0, onLeave: false };
              const gap = contractGap(employee, own);
              return (
                <tr key={employee.id} className="border-t">
                  <th className="p-2 text-left">{employee.name}</th>
                  <td className="p-2 text-right font-semibold">{formatHours(own.weekly)}</td>
                  <td className="p-2 text-right">{formatHours(employee.contractWeeklyHours)}</td>
                  <td className={`p-2 text-right font-bold ${gap.className}`}>{gap.label}</td>
                  <td className="hidden p-2 text-right md:table-cell">{formatHours(own.monthly)}</td>
                  <td className="hidden p-2 text-right md:table-cell">{days(employee.cpTakenDays)}</td>
                  <td className="hidden p-2 text-right md:table-cell">{days(employee.cpRemainingDays)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
