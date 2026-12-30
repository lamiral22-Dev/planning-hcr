import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { logout } from "@/actions/auth-actions";
import { ManagerMobileNav, ManagerNav } from "@/components/layout/manager-nav";
import { getCurrentUser } from "@/lib/auth";
import { loadDecisions } from "@/lib/manager-tasks";

export const metadata = {
  title: "Espace manager - Planning et pointage",
};

export default async function ManagerLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "MANAGER" && user.role !== "SUPER_ADMIN")) redirect("/login");
  const { count } = await loadDecisions();
  const nav = { isAdmin: user.role === "SUPER_ADMIN", pendingCount: count };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <header className="sticky top-0 z-30 hidden border-b border-slate-200 bg-white md:block print:hidden">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 px-4 py-2 lg:px-8">
          <ManagerNav {...nav} />
          <div className="flex items-center gap-4 text-sm">
            <span className="hidden font-semibold text-slate-900 xl:inline">{user.firstName} {user.lastName}</span>
            <Link href="/salarie/planning" className="font-semibold text-blue-700 underline">Mon planning</Link>
            <form action={logout}>
              <button type="submit" className="min-h-11 rounded-lg border border-slate-300 px-3 font-semibold text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700">Déconnexion</button>
            </form>
          </div>
        </div>
      </header>
      {/* En bas, la place du menu du téléphone */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-5 md:pb-8 lg:px-8 print:max-w-none print:p-0">{children}</main>
      <ManagerMobileNav {...nav} />
    </div>
  );
}
