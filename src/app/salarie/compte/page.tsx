import { redirect } from "next/navigation";
import { ChangePasswordForm } from "@/components/features/auth/change-password-form";
import { ChangePinForm } from "@/components/features/auth/change-pin-form";
import { getCurrentUser } from "@/lib/auth";

export default async function ComptePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-5 p-4">
      <div>
        <h1 className="text-2xl font-black tracking-tight text-gray-900">Mon compte</h1>
        <p className="text-sm text-gray-600">{user.firstName} {user.lastName} · {user.email}</p>
      </div>
      <ChangePinForm />
      <ChangePasswordForm />
    </div>
  );
}
