"use client";

import { useState, useTransition } from "react";
import { changeOwnPin } from "@/actions/auth-actions";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Button } from "@/components/ui/button";

export function ChangePinForm() {
  const [pending, startTransition] = useTransition();
  const [pin, setPin] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      const result = await changeOwnPin(pin);
      setFeedback(result.success
        ? { ok: true, text: "Code enregistré. Utilisez-le dès maintenant sur la tablette." }
        : { ok: false, text: result.error ?? "Le code n'a pas pu être enregistré." });
      if (result.success) setPin("");
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-2xl border border-gray-200 bg-white p-5">
      <div>
        <h2 className="text-lg font-bold">Mon code pour la tablette</h2>
        <p className="text-sm text-gray-600">Il sert à pointer au restaurant. Ne le partagez pas : il vaut votre signature.</p>
      </div>
      {feedback && <AlertBanner variant={feedback.ok ? "success" : "danger"}>{feedback.text}</AlertBanner>}
      <label className="text-sm font-semibold">Nouveau code (4 chiffres)
        <input
          inputMode="numeric" autoComplete="off" required maxLength={4} pattern="[0-9]{4}" value={pin}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
          className="mt-1 w-full rounded-lg border border-gray-300 p-2.5 text-base tracking-[0.5em]"
        />
      </label>
      <Button type="submit" disabled={pending || pin.length !== 4}>{pending ? "Enregistrement..." : "Enregistrer le code"}</Button>
    </form>
  );
}
