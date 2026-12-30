"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function SalarieNav({ pendingSwaps, showManagerLink }: { pendingSwaps: number; showManagerLink: boolean }) {
  const pathname = usePathname();
  const items = [
    { href: "/salarie/planning", label: "Planning", count: 0 },
    { href: "/salarie/bourses", label: "Échanges", count: pendingSwaps },
    { href: "/salarie/compte", label: "Mon compte", count: 0 },
    ...(showManagerLink ? [{ href: "/manager/planning", label: "Manager", count: 0 }] : []),
  ];

  return (
    <nav aria-label="Navigation salarié" className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)] print:hidden">
      <ul className="mx-auto flex max-w-lg">
        {items.map((item) => {
          const isActive = pathname === item.href;
          return (
            <li key={item.href} className="flex-1">
              <Link
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`flex min-h-14 items-center justify-center gap-1.5 px-1 text-sm font-semibold ${isActive ? "text-blue-700" : "text-gray-600"}`}
              >
                {item.label}
                {item.count > 0 && (
                  <span aria-label={`${item.count} à traiter`} className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">
                    {item.count}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
