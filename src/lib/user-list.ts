import type { Prisma, Role } from "@prisma/client";

export interface UserListItem {
  id: string;
  matricule: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  contractWeeklyHours: number;
  cpAdjustment: number;
  isActive: boolean;
  /** Un code tablette est défini (le code lui-même n'est jamais lisible). */
  hasPin: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const USER_LIST_SELECT = {
  id: true, matricule: true, email: true, firstName: true, lastName: true, role: true,
  contractWeeklyHours: true, cpAdjustment: true, isActive: true, pinHash: true, createdAt: true, updatedAt: true,
} satisfies Prisma.UserSelect;

/** Remplace le hachage du code par un simple indicateur : il ne doit atteindre ni l'écran ni le registre. */
export function toUserListItem({ pinHash, ...user }: Prisma.UserGetPayload<{ select: typeof USER_LIST_SELECT }>): UserListItem {
  return { ...user, hasPin: Boolean(pinHash) };
}
