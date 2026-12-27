# Plan d’implémentation — Fiabilisation de Caisse POS

**Date** : 2026-12-01 | **Spécification** : [spec.md](./spec.md)

## Résumé

Faire passer le prototype multi-commerce d’un ensemble d’écrans et de quelques opérations backend vers une caisse fiable, persistante et exploitable hors ligne. Le premier incrément rend les ventes enregistrées complètes et cohérentes : lignes, prix, remises, paiement, attribution à l’établissement et mise à jour de stock dans une transaction idempotente. Les étapes suivantes construisent les fonctions persistantes dépendantes : clients, synchronisation durable, inventaire, rapports/remboursements, restauration et gestion.

## Contexte technique

- **Langages et plateformes** : TypeScript, NestJS backend, React/Vite web, React Native/Expo mobile.
- **Dépendances** : Prisma, PostgreSQL, JWT, React Navigation.
- **Stockage** : PostgreSQL est la source serveur ; SQLite/Expo SQLite est déjà disponible côté mobile mais n’est pas encore utilisé pour une file métier durable.
- **Tests** : aucun fichier de test découvert et aucun script `test` à la racine. Les scripts existants sont build/typecheck. Validation ciblée du schéma Prisma et du build/typecheck pour le premier incrément ; ajouter des tests d’intégration de flux de ventes au fur et à mesure de la construction de l’infrastructure de test.
- **Application** : application mixte — API, SPA web et application mobile.
- **Contraintes** : respecter l’isolation entreprise/établissement ; ne pas présenter une intégration comme opérationnelle si elle n’est qu’un placeholder ; conserver les reçus historiques même après suppression d’un produit ; ne pas inclure les détails fiscaux sans validation métier.

## Vérification des principes

- PostgreSQL conservé comme moteur de référence : **conforme** à [architecture.md](./architecture.md).
- Transactions métier traitées atomiquement et événements d’outbox rattachés à la modification : **conforme** aux besoins de synchronisation documentés.
- Les écrans mobile ne doivent plus confondre données de démonstration et données réelles : **conforme** au constat du [README.md](../README.md).
- Aucune constitution de projet distincte n’a été trouvée ; le plan suit les contraintes et principes présents dans la documentation.

## Directives appliquées

Aucune directive de migration de framework n’est applicable. Les incréments conservent les technologies existantes et privilégient les contrats métier, les transactions, la validation d’entrées et les comportements existants.

## Étapes d’implémentation

### Phase 1 — P1 : ventes et paiements persistants

#### Étape 1.1 — Modèle de vente détaillé (REQ-001)

- Ajouter des lignes de vente avec instantanés de produit, remise/sous-total et lien de paiement.
- Préserver les lignes lorsque le produit est supprimé.
- Exécuter vente, paiement, décrément du stock suivi et événement d’outbox dans une seule transaction.

#### Étape 1.2 — API sûre et idempotente (REQ-001, REQ-006)

- Prendre l’entreprise et l’établissement du JWT plutôt que du corps client.
- Valider au moins une ligne, les quantités, le moyen de paiement et la remise ; calculer le total à partir du catalogue serveur.
- Reconnaître une retransmission de la même vente et refuser un identifiant réutilisé avec un contenu divergent.

#### Étape 1.3 — Flux caisse mobile complet (REQ-001)

- Envoyer lignes, remise, client instantané et moyen de paiement.
- Conserver le contrat des écrans d’historique et web tout en renvoyant les nouveaux détails enregistrés.

**Tâches**

- [x] T001 [Plan:1.1] Ajouter les lignes et instantanés nécessaires au schéma Prisma et au contrat de vente partagé dans `apps/backend/prisma/schema.prisma` et `packages/types/src/index.ts`.
- [x] T002 [Plan:1.1,1.2] Valider et enregistrer lignes, paiement, total serveur, stock suivi et outbox de façon atomique dans `apps/backend/src/modules/sales/`.
- [x] T003 [Plan:1.2,1.3] Dériver entreprise/établissement depuis le JWT, envoyer les détails de caisse et charger l’historique persisté dans `apps/mobile/lib/api.ts`, `apps/mobile/src/utils/sales.ts` et les écrans de ventes/rapports.
- [x] T004 [Plan:1.1,1.2,1.3] Valider le schéma Prisma, générer le client et exécuter build/typecheck ciblés du backend, des types et du mobile.

### Phase 2 — P1 : clients persistants

#### Étape 2.1 — Fiches clients et liaison aux ventes (REQ-004, REQ-001)

- Ajouter une entité client limitée à une entreprise et des points d’accès protégés.
- Remplacer les listes et mutations clients en mémoire du mobile par les données serveur.
- Lier les ventes à une fiche client persistée tout en conservant le libellé du ticket.

**Tâches**

- [x] T005 [Plan:2.1] Ajouter le modèle client et ses contraintes d’unicité/index au schéma `apps/backend/prisma/schema.prisma`.
- [x] T006 [Plan:2.1] Implémenter les opérations client filtrées par entreprise et protégées par rôle dans `apps/backend/src/modules/customers/`.
- [x] T007 [Plan:2.1] Connecter recherche, création, modification et suppression des clients mobiles à l’API dans `apps/mobile/src/context/DataContext.tsx` et `apps/mobile/src/screens/clients/`.
- [x] T008 [Plan:2.1] Relier les ventes aux clients persistés sans perdre l’instantané client du reçu dans `apps/backend/prisma/schema.prisma` et `apps/backend/src/modules/sales/`.

### Phase 3 — P1 : continuité hors ligne durable

#### Étape 3.1 — Persistance locale et synchronisation (REQ-002, REQ-001)

- Stocker transactions, file d’attente et catalogue cache localement, avec états, reprises et identifiants idempotents.
- Recharger ventes en attente après redémarrage ; synchroniser quand la connexion revient.
- Garder les instantanés du ticket en cas de conflit et exiger une validation responsable auditée ; ne jamais perdre silencieusement une vente.

**Tâches**

- [x] T009 [Plan:3.1] Définir les tables locales, migrations et accès SQLite pour le catalogue cache et les ventes en attente dans `apps/mobile/src/`.
- [x] T010 [Plan:3.1] Remplacer l’état mémoire des ventes par un dépôt local durable et recharger les files au démarrage dans `apps/mobile/src/context/DataContext.tsx`.
- [x] T011 [Plan:3.1] Rendre la synchronisation automatique au retour réseau, reprenable, idempotente et observable dans `apps/mobile/src/utils/sales.ts` et `apps/backend/src/modules/sales/`.
- [x] T012 [Plan:3.1] Signaler les conflits de prix/produits supprimés, garder le ticket et exiger une validation responsable auditée au lieu de recalculer silencieusement dans `apps/mobile/src/` et `apps/backend/src/modules/sales/`.

**Validation restante** : l’acceptation sur appareil (vente hors ligne, redémarrage, reconnexion, puis conflit de catalogue et approbation responsable) n’a pas été exécutée. Le schéma Prisma est appliqué à la base locale `stock_management`.

### Phase 4 — P1 : stock et historique des mouvements

#### Étape 4.1 — Inventaire cohérent (REQ-003, REQ-001)

- Enregistrer les mouvements de vente, correction et retour ; rendre leurs mises à jour atomiques.
- Ajouter seuils configurables et vue des alertes.
- Centraliser les mises à jour de stock au serveur et réconcilier l’affichage après synchronisation.

**Tâches**

- [x] T013 [Plan:4.1] Ajouter le modèle de mouvement, ses motifs, utilisateurs et index dans `apps/backend/prisma/schema.prisma`.
- [x] T014 [Plan:4.1] Implémenter entrées, corrections, seuils et historique de stock dans `apps/backend/src/modules/inventory/`.
- [x] T015 [Plan:4.1] Connecter alertes et ajustements des écrans produits et rapports à l’API dans `apps/mobile/src/screens/products/` et `apps/web/src/pages/ProductsPage.tsx`.

**Validation restante** : le schéma a été appliqué à la base locale `stock_management` et les tables principales, dont `StockMovement`, ont été vérifiées. Les endpoints n’ont pas encore été testés à l’exécution.

### Phase 5 — P1 : historique, remboursements et rapports

#### Étape 5.1 — Opérations consultables et réversibles (REQ-005, REQ-001, REQ-003)

- Recharger l’historique avec filtres de période, paiement et statut, pagination, et périmètre d’établissement imposé par le JWT.
- Ajouter un remboursement intégral traçable, avec motif et responsable, protégé par rôle et idempotent ; restaurer le stock au plus une fois.
- Rendre les totaux cohérents avec les ventes terminées et exclure les remboursements.

**Tâches**

- [x] T016 [Plan:5.1] Compléter contrats et filtres d’historique de vente dans `apps/backend/src/modules/sales/` et `packages/types/src/index.ts`.
- [x] T017 [Plan:5.1] Ajouter une opération de remboursement traçable et son mouvement de stock dans `apps/backend/src/modules/sales/`.
- [x] T018 [Plan:5.1] Connecter historique, détail et rapports mobiles aux données backend dans `apps/mobile/src/screens/sales/` et `apps/mobile/src/screens/reports/`.
- [x] T019 [Plan:5.1] Recalculer les indicateurs web à partir des détails des ventes persistées dans `apps/web/src/pages/`.

**Validation** : test d’intégration exécuté contre PostgreSQL local couvrant filtres/pagination, contrôle d’accès, enregistrement et répétition idempotente d’un remboursement, statut de paiement, retour de stock et événement d’outbox. Builds backend/web et typecheck mobile exécutés.

### Phase 6 — P1 : administration et cloisonnement multi-établissement

#### Étape 6.1 — Équipe, rôles et périmètre d’accès (REQ-006)

- Remplacer les services factices de gestion utilisateurs, rôles, permissions, entreprises et établissements.
- Protéger les opérations backend par authentification, autorisation et périmètre entreprise/établissement.
- Ajouter écrans de gestion au back-office selon les permissions.

**Tâches**

- [x] T020 [Plan:6.1] Persister la gestion des utilisateurs et attribuer des rôles avec DTO validés dans `apps/backend/src/modules/users/`.
- [x] T021 [Plan:6.1] Remplacer les réponses factices des modules organisation et permissions par des données filtrées et protégées dans `apps/backend/src/modules/companies/`, `branches/`, `roles/` et `permissions/`.
- [x] T022 [Plan:6.1] Ajouter les écrans d’administration et les routes protégées dans `apps/web/src/`.
- [x] T023 [Plan:6.1] Vérifier l’isolation entre entreprises et établissements à travers les endpoints métier et leurs requêtes dans `apps/backend/src/modules/`.

**Validation** : test d’intégration PostgreSQL couvrant création/modification/suppression d’utilisateurs, mot de passe haché, gestion des établissements, permissions et rôles, refus d’élévation et isolation multi-entreprise ; build backend/web et typecheck mobile exécutés.

### Phase 7 — P1 pour restauration : commandes et cuisine persistantes

#### Étape 7.1 — Salle, commande et ticket cuisine (REQ-007, REQ-001, REQ-002)

- Persister tables, commandes ouvertes, lignes envoyées et transitions d’état cuisine.
- Recharger l’état après redémarrage et synchroniser les transitions entre appareils.
- Clôturer une commande en créant une vente complète sans perdre les lignes déjà envoyées.

**Tâches**

- [x] T024 [Plan:7.1] Ajouter modèles et états persistants de salle/cuisine dans `apps/backend/prisma/schema.prisma`.
- [x] T025 [Plan:7.1] Créer API de commandes et tickets cuisine, filtrée par établissement dans `apps/backend/src/modules/`.
- [x] T026 [Plan:7.1] Remplacer les données mémoire de tables et cuisine par les opérations API dans `apps/mobile/src/context/DataContext.tsx` et `apps/mobile/src/screens/hospitality/`.
- [x] T027 [Plan:7.1] Connecter écran cuisine web et transitions partagées aux commandes persistées dans `apps/web/src/pages/KitchenPage.tsx`.

**Validation** : schéma Prisma synchronisé avec PostgreSQL ; test d’intégration couvrant isolation d’établissement, accès aux tables, commande/ticket persistés, transitions cuisine, clôture idempotente et stock ; build backend/web et typecheck mobile exécutés.

### Phase 8 — P2 : sessions de caisse, fournisseurs et achats

#### Étape 8.1 — Rapprochement et approvisionnement (REQ-008, REQ-003)

- Enregistrer ouverture/fermeture, fonds, entrées/sorties, ventes et écarts de caisse.
- Gérer fournisseurs, achats, réception et mouvements de stock liés.

**Tâches**

- [x] T028 [Plan:8.1] Ajouter modèles de session et mouvements d’espèces dans `apps/backend/prisma/schema.prisma`.
- [x] T029 [Plan:8.1] Implémenter ouverture, clôture, calcul du solde attendu et rapprochement dans `apps/backend/src/modules/`.
- [x] T030 [Plan:8.1] Ajouter fournisseurs, commandes d’achat et réception de stock dans `apps/backend/src/modules/`.
- [x] T031 [Plan:8.1] Ajouter les parcours de gestion associés au back-office web dans `apps/web/src/`.

**Validation** : schéma PostgreSQL synchronisé ; test d’intégration couvrant ouverture/clôture, calcul des espèces attendues, écart, association des ventes à la session, permissions, isolation, fournisseur, achat et réception idempotente du stock ; build backend/web, typecheck mobile et contrôle du diff exécutés.

### Phase 9 — P3 : périphériques et exigences métier validées

#### Étape 9.1 — Impression, export et fiscalité (REQ-009)

- Remplacer le faux test d’imprimante par une intégration réellement supportée et testable.
- Définir les reçus et exports, puis ajouter les adaptateurs comptables/fiscaux seulement après validation des obligations locales.

**Tâches**

- [x] T032 [Plan:9.1] Impression ESC/POS (80/58 mm, QR natif) : navigateur Windows, imprimante réseau 9100 et Bluetooth BLE sur mobile.
- [x] T033 [Plan:9.1] Obligations formalisées à partir du décret 2019-1126 dans [fiscalite-nacef.md](./fiscalite-nacef.md). Le cahier des charges NACEF (réservé aux fournisseurs accrédités) et les taux de TVA par activité restent à valider.
- [x] T034 [Plan:9.1] Journal fiscal inaltérable et chaîné, TVA par produit, tickets numérotés (vente, remboursement, copie), rapports X/Z, vérification d’intégrité, traces et alarmes, file de transmission prête pour la passerelle homologuée (`apps/backend/src/modules/fiscal/`).
- [x] T038 [Plan:9.1] Chaîne de transmission indépendante du protocole : ordre strict par établissement, reprise avec attente croissante, idempotence, refus bloquants et remise en file, bail entre instances, suivi des pannes (art. 13 : alertes 24 h / 72 h, plafond de 10 jours par an), état dans le back-office, simulateur de plateforme et test de bout en bout.
- [x] T039 [Plan:9.1] Clôture par utilisateur et tiroir-caisse : rapports X et Z ventilés par utilisateur (caissier, vendeur, serveur) et par mode de paiement, noms figés et chaînés dans la clôture ; session de caisse détaillée par mode de paiement ; un remboursement en espèces sort de la session en cours (il n'était pas déduit si la vente datait d'une session précédente) ; déclencheurs d'inaltérabilité créés seulement s'ils manquent (interblocage au démarrage de plusieurs instances).
- [x] T040 [Plan:9.1] Plusieurs caisses par établissement : chaque caisse a son journal numéroté et chaîné, son grand total, sa clôture Z, son tiroir et sa file de transmission ; gestion des caisses par le propriétaire (audit, désactivation contrôlée) ; choix de la caisse sur chaque poste web et mobile (en-tête `X-Cash-Register-Id`, ventes hors ligne rattachées à leur caisse) ; rapport X détaillé par caisse ; migration sans perte de l'ancien journal (`db:migrate:registers`).
- [x] T041 [Plan:9.1] Installateur Windows hors ligne (`CaissePOS-Setup.exe`, clé USB) : serveur, back-office, Node.js et PostgreSQL locaux embarqués, sans Internet ni droits administrateur ; installation reprenable, mise à jour sans perte de données, raccourcis démarrer/arrêter/désinstaller (`deployment/windows/build-setup.mjs`).
- [ ] T042 [Plan:9.2] Version de test en ligne sur Render (offre gratuite) : API et back-office à une seule adresse, base PostgreSQL et données de démonstration (`render.yaml`, `deployment/render/DEPLOIEMENT-RENDER.md`). Configuration testée en local ; reste la mise en ligne.
- [ ] T035 [Plan:9.1] Adaptateur du protocole officiel NACEF (signature par certificat, format du QR code) après accréditation sur homologation.nacef.tn.
- [x] T036 [Plan:9.1] Mode formation (article 5) : `POST /fiscal/training-tickets`, tickets « sans valeur fiscale » journalisés, comptés dans X/Z, bandeau sur la caisse mobile. Impression Bluetooth BLE sur mobile (recherche, choix, largeur 58/80 mm, impression automatique, copies numérotées et tickets de remboursement). Nécessite un build natif (`expo run:android`), pas Expo Go.
- [x] T037 [Plan:9.1] Robustesse mobile (test sur émulateur Android) : session conservée dans le stockage chiffré du téléphone et jeton d’accès renouvelé automatiquement (web et mobile : il expirait au bout de 15 minutes sans renouvellement, ce qui bloquait la synchronisation et l’émission des tickets fiscaux) ; écrans sous la barre d’état Android corrigés ; copies fiscales numérotées et tickets de remboursement imprimables depuis le détail d’une vente ; encaissement des tables bloqué en mode formation ; lignes du ticket repliées au lieu d’être tronquées en 58 mm.

**Validation** : test d’intégration `fiscal.integration.test.js` contre PostgreSQL couvrant la numérotation, le calcul TVA/remise en millimes, la répétition idempotente, la date future refusée, le remboursement, la copie, les rapports X/Z, le refus des modifications et suppressions par la base, et la détection d’une suppression frauduleuse. Builds backend/web et typecheck de tous les workspaces exécutés ; tickets web vérifiés dans le navigateur.

## Structure de projet concernée

```text
apps/backend/prisma/schema.prisma
apps/backend/src/modules/{sales,payments,products,synchronization,users,companies,branches,roles,permissions}/
apps/mobile/lib/api.ts
apps/mobile/src/{context,screens,utils}/
apps/web/src/{pages,lib,auth}/
packages/types/src/
docs/{spec,plan}.md
```

## Stratégie de validation

### Parcours critiques

1. Connexion et accès à un espace et établissement autorisés.
2. Vente en ligne : créer panier, enregistrer, relire la vente, ses lignes et paiement.
3. Vente hors ligne : sauvegarder, redémarrer, synchroniser une seule fois et réconcilier le statut.
4. Vendre et rembourser un produit, puis vérifier le stock et les rapports.
5. Pour restauration : transmettre une commande à la cuisine, faire évoluer son état et encaisser la table.

### Outils et environnement

- **API** : tests d’intégration NestJS avec base PostgreSQL réelle ; démarrer la dépendance PostgreSQL via `docker-compose` lorsque Docker est disponible.
- **Web SPA** : Playwright pour les flux visibles dans un navigateur ; Node.js 22.14 est disponible. Playwright n’est pas installé actuellement.
- **Mobile** : tests de logique/dépôt pour SQLite et vérification sur simulateur/appareil pour l’offline ; environnement simulateur non vérifié dans ce lot.
- **Commandes existantes** : `npm run build`, `npm run typecheck`, `npm --workspace apps/backend run db:validate` (nécessite `DATABASE_URL`).
- **Tests existants** : aucun fichier `.spec.ts`/`.test.ts` détecté et aucun script `test` racine détecté.
- **Disponibilité actuelle** : Docker non disponible dans l’environnement vérifié. PostgreSQL local n’a pas été vérifié ; `db:validate` sans `DATABASE_URL` échoue avant l’analyse du schéma. L’URL de validation peut être fournie temporairement sans démarrer la base.

### Repli et lacunes connues

- Le repli sans Docker est une base PostgreSQL locale ; une base SQLite ne doit pas remplacer PostgreSQL, car elle ne valide pas les contraintes et transactions du moteur cible.
- Si PostgreSQL local est absent, l’intégration réelle est **non vérifiée** ; typecheck/build/prisma validate ne prouvent pas l’atomicité transactionnelle.
- Si Playwright ne peut pas être installé, garder les tests API et signaler que rendu et navigation navigateur ne sont pas validés. L’absence de Docker ne justifie pas l’abandon des tests navigateur.

### Données de test et critères de PASS

- Générer des IDs de test uniques ; créer entreprise, établissement, utilisateur, produit et ventes de test au démarrage puis nettoyer les données créées.
- Vérifier les parcours complets en écrivant puis relisant les données ; tester les refus d’accès, les quantités invalides et la répétition d’une requête.
- **PASS vente** : vente et paiement sont retrouvés avec les lignes exactes, et seconde soumission identique ne crée pas de doublon.
- **PASS offline** : après redémarrage, chaque vente est encore en attente puis synchronisée une fois, sans écart entre le reçu et la donnée serveur.
- **PASS stock/remboursement** : ventes concurrentes ne produisent pas de stock négatif et un remboursement ne restaure le stock qu’une fois.
- **PASS cloisonnement** : aucune lecture ou mutation d’une entreprise étrangère ne réussit.
- Chaque incrément doit exécuter les vérifications ciblées disponibles et rapporter précisément les tests réalisés, échoués ou non exécutés.

## Suivi de traçabilité

| REQ ID  | Besoin                                               | Étapes du plan                         | Éléments de preuve                                         |
| ------- | ---------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------- |
| REQ-001 | Vente complète et persistante                        | 1.1, 1.2, 1.3, 2.1, 3.1, 4.1, 5.1, 7.1 | `schema.prisma`, module `sales`, caisse mobile, historique |
| REQ-002 | Continuité hors ligne et synchronisation idempotente | 3.1, 7.1                               | SQLite mobile, file de synchronisation, outbox backend     |
| REQ-003 | Stock cohérent et traçable                           | 1.1, 4.1, 5.1, 8.1                     | module inventaire, mouvements, rapports                    |
| REQ-004 | Clients persistants liés aux ventes                  | 2.1                                    | module clients, écrans clients, ventes                     |
| REQ-005 | Historique, remboursements, rapports fiables         | 5.1                                    | API ventes, écrans rapports et historique                  |
| REQ-006 | Administration et isolation                          | 1.2, 6.1                               | JWT, guards, modules organisation                          |
| REQ-007 | Salle et cuisine persistantes                        | 7.1                                    | commandes, tables, tickets cuisine                         |
| REQ-008 | Caisse, fournisseurs et achats                       | 8.1                                    | sessions, fournisseurs, achats                             |
| REQ-009 | Impression et intégrations approuvées                | 9.1                                    | adaptateur imprimante, exports/intégrations                |
