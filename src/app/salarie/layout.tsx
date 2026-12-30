import { redirect } from "next/navigation";
import { SalarieNav } from "@/components/layout/salarie-nav";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function SalarieLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const pendingSwaps = await prisma.shiftSwap.count({
    where: { targetUserId: user.id, status: "EN_ATTENTE_EQUIPIER", shift: { startTime: { gt: new Date() } } },
  });

  return (
    <div className="pb-14 print:pb-0">
      {children}
      <SalarieNav pendingSwaps={pendingSwaps} showManagerLink={user.role !== "SALARIE"} />
    </div>
  );
}
