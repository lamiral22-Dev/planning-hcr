# Architecture

```
prisma/
  schema.prisma            Modèle de données
  migrations/              Évolutions du schéma, appliquées par `npm run db:deploy`
  vercel-build.ts          Mise à jour de la base avant la construction sur Vercel
  demo-data.ts             Jeu de démonstration (seed et bouton de réinitialisation)
  create-admin.ts          Création ou dépannage d'un administrateur
src/
  app/
    (auth)/login           Connexion
    pointage               Écran de la tablette, réservé aux appareils autorisés
    salarie/               Espace personnel sur téléphone : planning, échanges, compte
    manager/               Planning, vue par salarié, à traiter, paie, équipe, registre, tablettes
    api/                   Exports CSV, état de santé, données de démonstration
  actions/                 Actions serveur : seul point d'entrée des modifications
  components/features/     Écrans, rangés par espace
  components/ui/           Boutons, fenêtres, bannières
  lib/                     Logique métier
    hcr-rules.ts           Repos, plafonds, délai de prévenance, arrondi
    clocking.ts            Quel service est pointé, quel écart signaler (fonctions pures)
    clocking-service.ts    Début et fin de service en base
    kiosk.ts               Tablettes autorisées et vérification des codes
    pending-clockings.ts   Ce que le manager doit arbitrer
    payroll.ts             Pointages du mois, source unique de l'aperçu et du fichier
    auth.ts, password.ts   Sessions et hachage
  schemas/                 Validation Zod des entrées
```

## Règles à respecter

- Chaque action serveur vérifie le rôle, valide l'entrée, puis écrit la modification et sa trace d'audit dans la même transaction.
- Les droits sont contrôlés côté serveur, dans les mises en page, les pages et les actions. Il n'y a pas de middleware.
- Une action qui modifie des données appelle `refreshViews()`. Ne pas ajouter de `loading.tsx` aux pages concernées (voir `src/lib/refresh-views.ts`).
- Toute heure affichée passe par `src/lib/time-utils.ts` : le serveur tourne à l'heure universelle.
