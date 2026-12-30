import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { SalariePlanningView } from "@/components/features/salarie/planning/salarie-planning-view";
import { redirect } from "next/navigation";
import { subDays } from "date-fns";
import { findShiftToClock, isCoveredByEntry, isForgottenClockOut, plannedBlockEnd } from "@/lib/clocking";

export default async function SalariePlanningPage() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  // Récupération des shifts du salarié
  const [shifts, replacementRequests, leaves, employee] = await Promise.all([
    prisma.shift.findMany({
    where: {
      userId: user.id,
      status: { in: ["PUBLIE", "EN_ATTENTE_DEROGATION"] },
    },
    orderBy: {
      startTime: "asc",
    },
    }),
    prisma.shiftReplacementRequest.findMany({
      where: { shift: { userId: user.id }, status: "EN_ATTENTE" },
      include: {
        proposedUser: { select: { firstName: true, lastName: true } },
        shift: { select: { startTime: true, endTime: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.leaveRequest.findMany({
      where: { userId: user.id, status: { in: ["EN_ATTENTE", "APPROUVE"] } },
      orderBy: { startDate: "asc" },
    }),
    prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { createdAt: true, cpAdjustment: true },
    }),
  ]);

  const now = new Date();
  const recentEntries = await prisma.timeEntry.findMany({
    where: {
      userId: user.id,
      OR: [{ rawClockOutTime: null, arbitratedAt: null }, { clockInTime: { gte: subDays(now, 2) } }],
    },
    include: { shift: true },
    orderBy: { clockInTime: "desc" },
  });
  const openEntries = recentEntries.filter((entry) => !entry.rawClockOutTime && !entry.arbitratedAt);
  const activeEntry = openEntries.find((entry) => !isForgottenClockOut(entry, now));
  const clockedShiftIds = new Set(recentEntries.map((entry) => entry.shiftId));
  const publishedShifts = shifts.filter((shift) => shift.status === "PUBLIE");
  const shiftToClock = findShiftToClock(
    publishedShifts.filter((shift) => !clockedShiftIds.has(shift.id) && !isCoveredByEntry(shift, recentEntries)),
    now,
  );

  return (
    <SalariePlanningView
      employeeName={`${user.firstName} ${user.lastName}`}
      shifts={shifts.map((s) => ({
        id: s.id,
        startTime: s.startTime,
        endTime: s.endTime,
        status: s.status,
        isLateModification: s.isLateModification,
        acknowledgedAt: s.acknowledgedAt,
        derogationAcceptedAt: s.derogationAcceptedAt,
        planningVersion: s.planningVersion,
        leaveAction: s.leaveAction,
      }))}
      leaves={leaves.map((leave) => ({
        id: leave.id, type: leave.type, status: leave.status, dayPeriod: leave.dayPeriod,
        startDate: leave.startDate.toISOString().slice(0, 10),
        endDate: leave.endDate.toISOString().slice(0, 10),
      }))}
      cpBalance={{ hireDate: employee.createdAt.toISOString(), adjustment: employee.cpAdjustment }}
      clocking={{
        activeEntry: activeEntry ? {
          id: activeEntry.id,
          clockInTime: activeEntry.clockInTime,
          plannedEnd: activeEntry.shift ? plannedBlockEnd(activeEntry.shift, publishedShifts) : null,
        } : null,
        shiftToClock: shiftToClock ? { startTime: shiftToClock.startTime, endTime: shiftToClock.endTime } : null,
        forgottenClockIn: openEntries.find((entry) => isForgottenClockOut(entry, now))?.clockInTime ?? null,
      }}
      replacementRequests={replacementRequests.map((request) => ({
        id: request.id,
        proposedEmployee: `${request.proposedUser.firstName} ${request.proposedUser.lastName}`,
        startTime: request.shift.startTime,
        endTime: request.shift.endTime,
      }))}
    />
  );
}
