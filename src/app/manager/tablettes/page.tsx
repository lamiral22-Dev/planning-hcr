import { redirect } from "next/navigation";
import { activateKiosk } from "@/actions/kiosk-actions";
import { KioskDeviceList } from "@/components/features/manager/tablettes/kiosk-device-list";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatAppDay } from "@/lib/time-utils";

export const metadata = { title: "Tablettes de pointage" };

export default async function TablettesPage() {
  const user = await getCurrentUser();
  if (user?.role !== "SUPER_ADMIN") redirect("/manager/planning");
  const [devices, withoutPin] = await Promise.all([
    prisma.kioskDevice.findMany({
      where: { revokedAt: null },
      include: { createdBy: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.user.findMany({
      where: { isActive: true, role: { in: ["SALARIE", "MANAGER"] }, pinHash: null },
      select: { firstName: true, lastName: true },
      orderBy: { lastName: "asc" },
    }),
  ]);

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-black tracking-tight text-slate-900">Tablettes de pointage</h1>

      {withoutPin.length > 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          Sans code, ces personnes n&apos;apparaissent pas sur la tablette :{" "}
          <strong>{withoutPin.map((person) => `${person.firstName} ${person.lastName}`).join(", ")}</strong>.
          Donnez-leur un code dans Équipe, ou demandez-leur d&apos;en choisir un dans Mon compte.
        </p>
      )}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold">Utiliser cet appareil pour pointer</h2>
        <p className="text-sm text-slate-600">
          Ouvrez cette page sur la tablette du restaurant, puis validez. Votre session sera fermée et l&apos;appareil
          affichera seulement l&apos;écran de pointage. En cas de panne, un autre appareil peut prendre le relais de la même façon.
        </p>
        <form action={activateKiosk} className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-semibold">Nom de la tablette
            <input name="name" required maxLength={60} defaultValue="Tablette du restaurant" className="mt-1 block w-72 rounded-lg border border-slate-300 p-2.5 font-normal" />
          </label>
          <Button type="submit" size="lg">Activer cet appareil</Button>
        </form>
      </section>

      <KioskDeviceList devices={devices.map((device) => ({
        id: device.id,
        name: device.name,
        detail: `Activée le ${formatAppDay(device.createdAt)}${device.createdBy ? ` par ${device.createdBy.firstName} ${device.createdBy.lastName}` : ""}`,
      }))} />
    </div>
  );
}
