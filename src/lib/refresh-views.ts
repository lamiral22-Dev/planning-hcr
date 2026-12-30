import { revalidatePath } from "next/cache";

/**
 * À appeler au début de chaque action qui modifie des données : la réponse de l'action contient alors
 * directement les écrans à jour, sans second appel (router.refresh) côté client.
 *
 * Attention : ne pas ajouter de loading.tsx sur les pages mises à jour ainsi. Mesuré sur
 * /manager/planning avec Next 15.5 : l'écran restait figé après environ 5 % des actions.
 */
export function refreshViews(): void {
  revalidatePath("/", "layout");
}
