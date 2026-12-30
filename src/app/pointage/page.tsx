import type { Metadata } from "next";
import Link from "next/link";
import { KioskView } from "@/components/features/pointage/kiosk-view";
import { isForgottenClockOut } from "@/lib/clocking";
import { getKioskDevice } from "@/lib/kiosk";
import { prisma } from "@/lib/prisma";
import { appDayKey, appInterval, formatAppTime } from "@/lib/time-utils";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pointage" };

export default async function PointagePage() {
  const device = await getKioskDevice();
  if (!device) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-2xl font-black">Cet appareil ne permet pas de pointer</h1>
        <p className="max-w-md text-gray-600">
          On pointe sur la tablette du restaurant. Pour utiliser cet appareil, un administrateur doit se connecter puis ouvrir la page Tablettes.
        </p>
        <Link href="/login" className="rounded-lg bg-blue-600 px-5 py-3 font-semibold text-white">Se connecter</Link>
      </main>
    );
  }

  const now = new Date();
  const today = appInterval(appDayKey(now), "00:00", "00:00");
  const people = await prisma.user.findMany({
    where: { isActive: true, pinHash: { not: null } },
    select: {
      id: true, firstName: true, lastName: true,
      shifts: {
        where: { status: "PUBLIE", startTime: { gte: today.startTime, lt: today.endTime } },
        select: { startTime: true, endTime: true },
        orderBy: { startTime: "asc" },
      },
      timeEntries: {
        where: { rawClockOutTime: null, arbitratedAt: null },
        select: { clockInTime: true },
        orderBy: { clockInTime: "desc" },
        take: 1,
      },
    },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });

  return (
    <KioskView people={people.map((person) => {
      const entry = person.timeEntries[0];
      return {
        id: person.id,
        name: `${person.firstName} ${person.lastName.charAt(0)}.`,
        workingSince: entry && !isForgottenClockOut(entry, now) ? formatAppTime(entry.clockInTime) : null,
        todayShifts: person.shifts.map((shift) => `${formatAppTime(shift.startTime)} - ${formatAppTime(shift.endTime)}`),
      };
    })} />
  );
}
