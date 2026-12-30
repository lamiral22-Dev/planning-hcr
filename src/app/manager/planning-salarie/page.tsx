import { addDays, format, isValid, parse, startOfWeek } from "date-fns";
import { prisma } from "@/lib/prisma";
import { leaveDate } from "@/lib/leave-utils";
import { fromAppTime, toAppTime } from "@/lib/time-utils";
import { PlanningQuinzaineView } from "@/components/features/manager/planning/planning-quinzaine-view";

export const dynamic = "force-dynamic";

export default async function ManagerEmployeePlanningPage({ searchParams }: { searchParams: Promise<{ du?: string }> }) {
  const { du } = await searchParams;
  const parsed = du ? parse(du, "yyyy-MM-dd", new Date()) : null;
  const monday = startOfWeek(parsed && isValid(parsed) ? parsed : toAppTime(new Date()), { weekStartsOn: 1 });
  const start = fromAppTime(monday);
  const end = fromAppTime(addDays(monday, 14));
  const [employees, shifts, leaves] = await Promise.all([
    prisma.user.findMany({
      where: {
        role: { in: ["SALARIE", "MANAGER"] },
        // Un ancien salarié n'apparaît que s'il a travaillé sur la période.
        OR: [{ isActive: true }, { shifts: { some: { status: { not: "ANNULE" }, startTime: { lt: end }, endTime: { gt: start } } } }],
      },
      select: { id: true, firstName: true, lastName: true, isActive: true, role: true },
      orderBy: [{ isActive: "desc" }, { lastName: "asc" }],
    }),
    prisma.shift.findMany({
      where: { status: { not: "ANNULE" }, startTime: { lt: end }, endTime: { gt: start } },
      select: { id: true, userId: true, startTime: true, endTime: true, status: true, isLateModification: true },
      orderBy: { startTime: "asc" },
    }),
    prisma.leaveRequest.findMany({
      where: { status: { in: ["EN_ATTENTE", "APPROUVE"] }, startDate: { lt: end }, endDate: { gte: leaveDate(format(monday, "yyyy-MM-dd")) } },
      select: { id: true, userId: true, type: true, status: true, startDate: true, endDate: true, dayPeriod: true },
      orderBy: { startDate: "asc" },
    }),
  ]);

  return (
    <PlanningQuinzaineView
      periodStart={format(monday, "yyyy-MM-dd")}
      employees={employees.map((employee) => ({
        id: employee.id,
        name: `${employee.firstName} ${employee.lastName}`,
        role: employee.role === "MANAGER" ? "Manager" : "Salarié",
        isActive: employee.isActive,
      }))}
      shifts={shifts.map((shift) => ({
        ...shift,
        startTime: shift.startTime.toISOString(),
        endTime: shift.endTime.toISOString(),
      }))}
      leaves={leaves.map((leave) => ({
        ...leave,
        startDate: leave.startDate.toISOString().slice(0, 10),
        endDate: leave.endDate.toISOString().slice(0, 10),
      }))}
    />
  );
}
