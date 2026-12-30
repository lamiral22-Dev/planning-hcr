"use client";

import { useState, useTransition } from "react";
import { changeOwnPassword } from "@/actions/auth-actions";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Button } from "@/components/ui/button";

const inputClass = "mt-1 w-full rounded-lg border border-gray-300 p-2.5 text-base";

export function ChangePasswordForm() {
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const newPassword = String(data.get("newPassword"));
    if (newPassword !== String(data.get("confirmation"))) {
      setFeedback({ ok: false, text: "Les deux nouveaux mots de passe sont différents." });
      return;
    }
    startTransition(async () => {
      const result = await changeOwnPassword({ currentPassword: String(data.get("currentPassword")), newPassword });
      setFeedback(result.success
        ? { ok: true, text: "Mot de passe changé. Vos autres appareils ont été déconnectés." }
        : { ok: false, text: result.error ?? "Le mot de passe n'a pas pu être changé." });
      if (result.success) form.reset();
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-2xl border border-gray-200 bg-white p-5">
      <h2 className="text-lg font-bold">Changer mon mot de passe</h2>
      {feedback && <AlertBanner variant={feedback.ok ? "success" : "danger"}>{feedback.text}</AlertBanner>}
      <label className="text-sm font-semibold">Mot de passe actuel
        <input name="currentPassword" type="password" required autoComplete="current-password" className={inputClass} />
      </label>
      <label className="text-sm font-semibold">Nouveau mot de passe (8 caractères minimum)
        <input name="newPassword" type="password" required minLength={8} autoComplete="new-password" className={inputClass} />
      </label>
      <label className="text-sm font-semibold">Confirmer le nouveau mot de passe
        <input name="confirmation" type="password" required minLength={8} autoComplete="new-password" className={inputClass} />
      </label>
      <Button type="submit" disabled={pending}>{pending ? "Enregistrement..." : "Changer le mot de passe"}</Button>
    </form>
  );
}
