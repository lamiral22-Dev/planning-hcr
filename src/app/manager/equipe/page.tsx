import React from "react";
import { prisma } from "@/lib/prisma";
import { requireUserWithRoles } from "@/lib/auth";
import { EquipeView } from "@/components/features/manager/equipe/equipe-view";
import { toUserListItem, USER_LIST_SELECT } from "@/lib/user-list";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Gestion de l'Équipe | Planning & Pointage HCR",
};

export default async function ManagerEquipePage() {
  const currentUser = await requireUserWithRoles(["MANAGER", "SUPER_ADMIN"]);

  const users = await prisma.user.findMany({
    select: USER_LIST_SELECT,
    orderBy: [{ isActive: "desc" }, { lastName: "asc" }, { firstName: "asc" }],
  });

  return (
    <div className="container mx-auto px-4 py-6 max-w-7xl">
      <EquipeView
        initialUsers={users.map(toUserListItem)}
        currentUserId={currentUser.id}
        canManage={currentUser.role === "SUPER_ADMIN"}
      />
    </div>
  );
}
