import { TasksView } from "@/components/features/manager/arbitrage/tasks-view";
import { loadDecisions, loadPlanningFollowUp } from "@/lib/manager-tasks";
import { formatAppTime } from "@/lib/time-utils";

export const dynamic = "force-dynamic";

const fullName = (user: { firstName: string; lastName: string }) => `${user.firstName} ${user.lastName}`;

export default async function ManagerTasksPage() {
  const [{ clockings, swaps, leaves }, followUp] = await Promise.all([loadDecisions(), loadPlanningFollowUp()]);

  const discrepancies = [
    ...clockings.entries.map((entry) => ({
      id: entry.id,
      timeEntryId: entry.id,
      shiftId: entry.shiftId ?? "",
      employeeName: fullName(entry.user),
      date: entry.clockInTime.toISOString(),
      plannedStart: entry.shift?.startTime.toISOString() ?? null,
      plannedEnd: entry.plannedEnd?.toISOString() ?? null,
      rawClockIn: entry.clockInTime.toISOString(),
      rawClockOut: entry.rawClockOutTime?.toISOString() ?? null,
      roundedClockOut: entry.roundedClockOutTime?.toISOString() ?? null,
      employeeReason: entry.discrepancyReason,
      currentQualification: entry.qualification,
    })),
    ...clockings.unclocked.map((shift) => ({
      id: `unclocked-${shift.id}`,
      shiftId: shift.id,
      employeeName: fullName(shift.user),
      date: shift.startTime.toISOString(),
      plannedStart: shift.startTime.toISOString(),
      plannedEnd: shift.endTime.toISOString(),
      rawClockIn: null,
      rawClockOut: null,
      roundedClockOut: null,
      employeeReason: null,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <TasksView
      discrepancies={discrepancies}
      followUp={followUp}
      swaps={swaps.map((swap) => ({
        id: swap.id,
        shiftId: swap.shiftId,
        shiftDate: swap.shift.startTime.toISOString(),
        shiftTime: `${formatAppTime(swap.shift.startTime)} - ${formatAppTime(swap.shift.endTime)}`,
        requesterName: fullName(swap.requester),
        targetUserName: fullName(swap.targetUser),
        reason: swap.reason,
      }))}
      leaves={leaves.map((leave) => ({
        id: leave.id, type: leave.type, dayPeriod: leave.dayPeriod, employee: fullName(leave.user),
        startDate: leave.startDate.toISOString().slice(0, 10),
        endDate: leave.endDate.toISOString().slice(0, 10), reason: leave.reason,
      }))}
    />
  );
}
