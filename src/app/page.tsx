import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getKioskDevice } from "@/lib/kiosk";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (user) redirect(user.role === "SALARIE" ? "/salarie/planning" : "/manager/planning");
  redirect(await getKioskDevice() ? "/pointage" : "/login");
}
