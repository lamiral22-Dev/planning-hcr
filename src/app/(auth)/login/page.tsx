import { redirect } from "next/navigation";
import { LoginForm } from "@/components/features/auth/login-form";
import { getCurrentUser } from "@/lib/auth";
import { isDemoModeEnabled } from "@/lib/demo-mode";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  if (await getCurrentUser()) redirect("/");
  const { demo } = await searchParams;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-gray-50 p-4">
      {demo && (
        <p role="status" className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-3 text-center text-sm">
          {demo === "ok" ? "Données de test rechargées." : "Les données de test n'ont pas pu être rechargées."}
        </p>
      )}
      <LoginForm isDemoMode={isDemoModeEnabled()} />
    </div>
  );
}
