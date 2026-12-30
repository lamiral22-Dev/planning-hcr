"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { logout } from "@/actions/auth-actions";

interface Props {
  isAdmin: boolean;
  /** Décisions en attente, affichées sur « À traiter ». */
  pendingCount: number;
}

const MAIN = [
  { href: "/manager/a-traiter", label: "À traiter" },
  { href: "/manager/planning", label: "Planning" },
  { href: "/manager/equipe", label: "Équipe" },
];

function moreItems(isAdmin: boolean) {
  return [
    { href: "/manager/planning-salarie", label: "Par salarié" },
    { href: "/manager/paie", label: "Paie" },
    { href: "/manager/audit", label: "Registre" },
    ...(isAdmin ? [{ href: "/manager/tablettes", label: "Tablettes" }] : []),
  ];
}

function CountBadge({ count }: { count: number }) {
  if (!count) return null;
  return <span aria-label={`${count} à traiter`} className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">{count}</span>;
}

/** Menu en haut de page, à partir de la tablette. */
export function ManagerNav({ isAdmin, pendingCount }: Props) {
  const pathname = usePathname();
  return (
    <nav className="hidden flex-wrap items-center gap-1 md:flex" aria-label="Navigation principale manager">
      {[...MAIN, ...moreItems(isAdmin)].map((item) => {
        const isActive = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            className={`flex min-h-11 items-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors ${isActive ? "bg-blue-50 font-semibold text-blue-700" : "text-slate-700 hover:bg-slate-100 hover:text-blue-700"}`}
          >
            {item.label}
            {item.href === "/manager/a-traiter" && <CountBadge count={pendingCount} />}
          </Link>
        );
      })}
    </nav>
  );
}

/** Menu en bas d'écran, sous le pouce, sur téléphone. */
export function ManagerMobileNav({ isAdmin, pendingCount }: Props) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const more = moreItems(isAdmin);
  const itemClass = (active: boolean) =>
    `flex min-h-14 w-full items-center justify-center gap-1.5 px-1 text-sm font-semibold ${active ? "text-blue-700" : "text-slate-700"}`;

  return (
    <div className="md:hidden print:hidden">
      {open && (
        <>
          <button type="button" aria-label="Fermer le menu" className="fixed inset-0 z-40 bg-slate-950/40" onClick={() => setOpen(false)} />
          <div id="manager-more" className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-40 rounded-t-2xl border-t bg-white p-3 shadow-lg">
            {[...more, { href: "/salarie/planning", label: "Mon planning" }].map((item) => (
              <Link key={item.href} href={item.href} onClick={() => setOpen(false)} aria-current={pathname === item.href ? "page" : undefined}
                className={`flex min-h-12 items-center rounded-lg px-3 font-semibold ${pathname === item.href ? "bg-blue-50 text-blue-700" : "text-slate-800"}`}>
                {item.label}
              </Link>
            ))}
            <form action={logout} className="border-t pt-2">
              <button type="submit" className="min-h-12 w-full rounded-lg px-3 text-left font-semibold text-red-700">Se déconnecter</button>
            </form>
          </div>
        </>
      )}
      <nav aria-label="Navigation manager sur téléphone" className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto flex max-w-lg">
          {MAIN.map((item) => (
            <li key={item.href} className="flex-1">
              <Link href={item.href} onClick={() => setOpen(false)} aria-current={pathname === item.href ? "page" : undefined} className={itemClass(pathname === item.href)}>
                {item.label}
                {item.href === "/manager/a-traiter" && <CountBadge count={pendingCount} />}
              </Link>
            </li>
          ))}
          <li className="flex-1">
            <button type="button" aria-expanded={open} aria-controls="manager-more" onClick={() => setOpen(!open)} className={itemClass(open || more.some((item) => item.href === pathname))}>Plus</button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
