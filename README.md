# Solution de Gestion de Planning & Pointage HCR

Application web conçue pour l'hôtellerie-restauration, optimisant l'organisation des plannings à la quinzaine, le pointage horodaté et la conformité légale conventionnelle[cite: 2].

## Fonctionnalités Clés

- **Planification & Grille type :** Modélisation d'une grille récurrente et publication à la quinzaine[cite: 2].
- **Banque de créneaux :** Dans le planning manager, les créneaux actifs du planning type peuvent être déposés plusieurs fois ou sélectionnés puis affectés au clic. Les créations restent soumises aux contrôles HCR et au délai de prévenance.
- **Services en coupure et de nuit :** Les services d'une même journée ne doivent pas se chevaucher ni dépasser 13 h d'amplitude ; le repos entre journées est de 11 h. Une fin le lendemain n'est admise que pour un début après 17 h et une fin avant 5 h.
- **Garde-fous HCR intégrés :** Blocage automatique en cas de non-respect du repos quotidien de 11h, du plafond de 48h/semaine ou des 2 jours de repos hebdomadaires[cite: 2, 3].
- **Délai de prévenance & Dérogations :** Alerte sur les changements à moins de 8 jours et émargement numérique obligatoire[cite: 2, 3].
- **Bourse d'échange de shifts :** Échanges directs entre équipiers sous contrôle de conformité et validation manager[cite: 2].
- **Congés :** Les CP sont crédités de 2,5 jours au premier de chaque mois à partir du premier jour d'embauche éligible. Le solde est projeté à la date de début, déduction faite des demandes réservées ; les dimanches et jours fériés nationaux ne sont pas décomptés. Les jours fériés sont indiqués sans interdire les affectations. Le manager arbitre les demandes et les décisions sont auditées.
- **Pointage & Arbitrage :** Clôture de service avec règle d'arrondi au quart d'heure et conservation de l'historique brut de pointage[cite: 2, 3].
- **Export Paie :** Extraction mensuelle conforme CSV/Excel pour le gestionnaire de paie[cite: 2, 3].

## Rôles & Accès

- **Salarié :** Consultation du planning nominatif, pointage de fin de shift, émargement et propositions d'échanges[cite: 2, 3].
- **Manager :** Création du planning, arbitrage contradictoire des pointages, validation des échanges et exports paie[cite: 2, 3].
- **Super-Admin :** Seul rôle autorisé à créer, modifier ou désactiver des comptes. Les managers consultent l'équipe en lecture seule.

## Stack Technique

- **Framework :** Next.js (App Router) + TypeScript strict[cite: 3]
- **Design :** Tailwind CSS + Shadcn UI[cite: 3]
- **Base de données :** PostgreSQL + Prisma ORM[cite: 3]
- **Validation :** Zod[cite: 3]
- **Dates :** `date-fns` & `date-fns-tz` (`Europe/Paris`)[cite: 3]
- **Tests :** Vitest (unitaires métier) & Playwright (E2E)[cite: 3]

## Architecture & Règles

- Les règles de développement et invariants métier sont détaillés dans [`GEMINI.md`](./GEMINI.md)[cite: 3].
- L'arborescence des dossiers et la topologie de l'application sont décrites dans [`ARCHITECTURE.md`](./ARCHITECTURE.md)[cite: 4].

## Mise en ligne et base de données

`npm run build` ne touche plus à la base. Les évolutions du schéma s'appliquent séparément, après une sauvegarde :

```bash
npm run db:deploy
```

- **Base neuve :** `npm run db:deploy` crée toutes les tables.
- **Base existante créée par `prisma db push` :** marquer une seule fois les migrations comme déjà appliquées, avant le premier `db:deploy` :

```bash
for m in 20261101000000_socle 20261120000000_restaurant_planning 20261123000000_leave_requests 20261124000000_cp_adjustment 20261125000000_leave_day_period; do npx prisma migrate resolve --applied "$m"; done
```

### Variables d'environnement

| Variable | Rôle |
| --- | --- |
| `DATABASE_URL` | Base PostgreSQL. Utiliser une base différente pour la production et pour les tests |
| `AUTH_SECRET` | Secret de signature des sessions, obligatoire |
| `ENABLE_DEMO_MODE` | `true` sur un environnement de test seulement. Toujours ignoré sur la production Vercel (`VERCEL_ENV=production`) |

### Premier administrateur

```bash
ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_FIRST_NAME=... ADMIN_LAST_NAME=... npm run admin:create
```

La même commande réinitialise le mot de passe d'un administrateur existant. Les comptes créés avant novembre 2026 depuis l'écran Équipe avaient un mot de passe enregistré en clair : ils sont refusés et doivent recevoir un nouveau mot de passe.

## Règles de pointage

- Le serveur choisit l'heure et le service : celui en cours, ou qui commence dans les deux heures. Un travail non prévu est accepté, puis soumis au manager.
- Deux services qui se suivent sans coupure se pointent en une seule fois.
- Au-delà de 10 minutes d'écart avec le planning, le salarié donne un motif et la ligne part dans Arbitrage.
- Une prise de poste sans fin après 16 heures est un oubli, à régulariser par le manager.
- Une affectation reste un brouillon invisible jusqu'à la publication. C'est la publication qui demande l'accord du salarié à moins de 8 jours.

## Vérification manuelle du planning

Dans `/manager/planning`, créer les lignes de postes du planning restaurant, configurer leurs horaires et jours fermés, puis affecter un salarié par glisser-déposer et par sélection suivie d'un clic. Vérifier les récapitulatifs hebdomadaires et mensuels, la publication par semaine, et le contrôle des règles HCR. Un remplacement à moins de huit jours doit rester en attente de l'accord du salarié affecté, disponible dans son planning personnel. Les horaires exceptionnels sont modifiables depuis la case ; la suppression doit être refusée lorsqu'un pointage, une demande d'échange ou une demande de remplacement y est associé.

Dans `/manager/planning-salarie`, vérifier que la navigation par quinzaine fonctionne sans commande de modification. Dans `/manager/planning`, vérifier que les anciens shifts sans poste associé ne sont pas attribués automatiquement à une ligne. Consulter le registre d'audit pour les traces de création, modification et publication. Les exports paie sont accessibles sous `/manager/paie` ; l'ancienne adresse `/manager/exports` reste disponible.

La migration des lignes de postes et des demandes de remplacement est sous `prisma/migrations/20261120000000_restaurant_planning`.

Pour vérifier les congés, comparer dans `/salarie/planning` les soldes au 30 novembre et au 1er décembre, puis demander un CP et l'arbitrer dans `/manager/arbitrage`. Vérifier les badges fériés dans les trois plannings et affecter un shift un jour férié. Un congé approuvé libère immédiatement les shifts concernés, même à moins de huit jours, avec une trace d'audit pour chaque libération. Dans `/manager/planning`, affecter un salarié en congé et confirmer l'arbitrage ; pour une affectation tardive, vérifier que le congé reste actif jusqu'à l'accord dérogatoire. Contrôler les événements et les versions dans l'audit. La migration correspondante est `prisma/migrations/20261123000000_leave_requests`.