"use client";

import { useState, useTransition } from "react";
import { revokeKiosk } from "@/actions/kiosk-actions";
import { Button } from "@/components/ui/button";

export function KioskDeviceList({ devices }: { devices: { id: string; name: string; detail: string }[] }) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-lg font-bold">Appareils autorisés</h2>
      {devices.length === 0 && <p className="text-sm text-slate-600">Aucune tablette activée : personne ne peut pointer.</p>}
      <ul className="divide-y divide-slate-200">
        {devices.map((device) => (
          <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-semibold">{device.name}</p>
              <p className="text-sm text-slate-600">{device.detail}</p>
            </div>
            {confirming === device.id ? (
              <div className="flex gap-2">
                <Button variant="outline" disabled={pending} onClick={() => setConfirming(null)}>Annuler</Button>
                <Button variant="danger" disabled={pending} onClick={() => startTransition(async () => {
                  await revokeKiosk(device.id);
                  setConfirming(null);
                })}>Confirmer le retrait</Button>
              </div>
            ) : (
              <Button variant="outline" onClick={() => setConfirming(device.id)}>Retirer</Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
