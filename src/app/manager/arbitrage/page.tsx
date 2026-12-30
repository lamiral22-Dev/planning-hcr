import React from "react";
import { prisma } from "@/lib/prisma";
import { ArbitrageView } from "@/components/features/manager/arbitrage/arbitrage-view";
import { subDays } from "date-fns";
import { loadPendingClockings } from "@/lib/pending-clockings";
import { formatAppDay, formatAppTime } from "@/lib/time-utils";

export const dynamic = "force-dynamic";

export default async function ManagerArbitragePage() {
  const now = new Date();
  const pending = await loadPendingClockings(now);

  // Refus récents : le manager doit savoir quel horaire est rétabli et quel service est à pourvoir.
  const refusals = await prisma.auditLog.findMany({
    where: { action: "DEROGATION_REFUSED", timestamp: { gte: subDays(now, 14) } },
    include: { user: { select: { firstName: true, lastName: true } } },
    orderBy: { timestamp: "desc" },
  });

  // Bourse d'échanges en attente de manager
  const pendingSwaps = await prisma.shiftSwap.findMany({
    where: {
      status: "EN_ATTENTE_MANAGER",
    },
    include: {
      shift: true,
      requester: true,
      targetUser: true,
    },
    orderBy: { createdAt: "desc" },
  });
  const pendingLeaves = await prisma.leaveRequest.findMany({
    where: { status: "EN_ATTENTE" },
    include: { user: { select: { firstName: true, lastName: true } } },
    orderBy: { createdAt: "asc" },
  });

  const discrepancies = [
    ...pending.entries.map((te) => ({
      id: te.id,
      timeEntryId: te.id,
      shiftId: te.shiftId ?? "",
      employeeName: `${te.user.firstName} ${te.user.lastName}`,
      date: te.clockInTime.toISOString(),
      plannedStart: te.shift?.startTime.toISOString() ?? null,
      plannedEnd: te.plannedEnd?.toISOString() ?? null,
      rawClockIn: te.clockInTime.toISOString(),
      rawClockOut: te.rawClockOutTime?.toISOString() ?? null,
      roundedClockOut: te.roundedClockOutTime?.toISOString() ?? null,
      employeeReason: te.discrepancyReason,
      currentQualification: te.qualification,
    })),
    ...pending.unclocked.map((s) => ({
      id: `unclocked-${s.id}`,
      shiftId: s.id,
      employeeName: `${s.user.firstName} ${s.user.lastName}`,
      date: s.startTime.toISOString(),
      plannedStart: s.startTime.toISOString(),
      plannedEnd: s.endTime.toISOString(),
      rawClockIn: null,
      rawClockOut: null,
      roundedClockOut: null,
      employeeReason: null,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const formattedSwaps = pendingSwaps.map((sw) => ({
    id: sw.id,
    shiftId: sw.shiftId,
    shiftDate: sw.shift.startTime.toISOString(),
    shiftTime: `${formatAppTime(sw.shift.startTime)} - ${formatAppTime(sw.shift.endTime)}`,
    requesterName: `${sw.requester.firstName} ${sw.requester.lastName}`,
    targetUserName: `${sw.targetUser.firstName} ${sw.targetUser.lastName}`,
    reason: sw.reason,
  }));

  return (
    <ArbitrageView
      discrepancies={discrepancies}
      swaps={formattedSwaps}
      refusals={refusals.map((log) => {
        const refused = log.payloadOld as { startTime: string; endTime: string };
        const outcome = log.payloadNew as { status: string; startTime: string; endTime: string; derogationComment: string | null };
        return {
          id: log.id,
          employee: log.user ? `${log.user.firstName} ${log.user.lastName}` : "Salarié supprimé",
          refused: `${formatAppDay(refused.startTime)}, ${formatAppTime(refused.startTime)} - ${formatAppTime(refused.endTime)}`,
          restored: outcome.status === "PUBLIE"
            ? `${formatAppDay(outcome.startTime)}, ${formatAppTime(outcome.startTime)} - ${formatAppTime(outcome.endTime)}` : null,
          comment: outcome.derogationComment,
        };
      })}
      leaves={pendingLeaves.map((leave) => ({
        id: leave.id, type: leave.type, dayPeriod: leave.dayPeriod, employee: `${leave.user.firstName} ${leave.user.lastName}`,
        startDate: leave.startDate.toISOString().slice(0, 10),
        endDate: leave.endDate.toISOString().slice(0, 10), reason: leave.reason,
      }))}
    />
  );
}
