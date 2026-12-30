"use client";

import { useCallback, useEffect, useState } from "react";

interface PinPadProps {
  disabled: boolean;
  error: string | null;
  onComplete: (pin: string) => void;
}

const PIN_LENGTH = 4;

/** Pavé numérique. Le code part dès le quatrième chiffre, puis la saisie se vide. */
export function PinPad({ disabled, error, onComplete }: PinPadProps) {
  const [digits, setDigits] = useState("");

  const press = useCallback((digit: string) => {
    if (disabled) return;
    const next = digits + digit;
    if (next.length === PIN_LENGTH) {
      setDigits("");
      onComplete(next);
    } else {
      setDigits(next);
    }
  }, [digits, disabled, onComplete]);
  const erase = useCallback(() => setDigits((current) => current.slice(0, -1)), []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === "Backspace") erase();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [press, erase]);

  const key = "flex min-h-20 items-center justify-center rounded-2xl border-2 border-slate-300 bg-white text-3xl font-bold active:bg-slate-200 disabled:opacity-50";
  return (
    <div>
      <div role="status" aria-label={`${digits.length} chiffre${digits.length > 1 ? "s" : ""} sur ${PIN_LENGTH}`} className="mb-3 flex justify-center gap-4">
        {Array.from({ length: PIN_LENGTH }, (_, index) => (
          <span key={index} className={`h-5 w-5 rounded-full border-2 border-slate-700 ${disabled || index < digits.length ? "bg-slate-700" : ""}`} />
        ))}
      </div>
      <p role="alert" className="mb-3 min-h-14 text-center text-lg font-semibold text-rose-800">{error}</p>
      <div className="grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
          <button key={digit} type="button" disabled={disabled} onClick={() => press(digit)} className={key}>{digit}</button>
        ))}
        <span />
        <button type="button" disabled={disabled} onClick={() => press("0")} className={key}>0</button>
        <button type="button" disabled={disabled || !digits} onClick={erase} className={`${key} text-lg`}>Effacer</button>
      </div>
    </div>
  );
}
