# Spécification — Fiabilisation de Caisse POS

**Date** : 2026-12-01  
**Statut** : Base de planification  
**Source** : Analyse du dépôt, de la documentation et des applications mobile, web et backend.

## Périmètre

Faire évoluer le prototype actuel vers une caisse exploitable au quotidien par des commerces tunisiens, en priorisant la fiabilité des ventes et des données. Le projet couvre les commerces de détail et les activités de restauration, sur mobile et sur web. PostgreSQL reste la base de données de référence.

La spécification distingue les écrans déjà présents des fonctions encore temporaires, en mémoire, ou uniquement décrites dans la documentation. Les modules fiscaux et les traitements de données personnelles devront être confirmés selon les exigences légales et les décisions du propriétaire du produit.

## Parcours utilisateur et critères d’acceptation

### US1 — Enregistrer et retrouver une vente (P1)

Le caissier compose un panier, applique une remise, choisit un moyen de paiement, encaisse et peut retrouver ensuite le ticket avec ses articles et montants exacts.

**Test indépendant** : créer une vente, redémarrer l’application, puis retrouver le détail et le paiement enregistrés.

1. **Étant donné** un caissier authentifié et des produits disponibles, **quand** il encaisse un panier, **alors** la vente, ses lignes, le total et le moyen de paiement sont enregistrés ensemble.
2. **Étant donné** une vente enregistrée, **quand** l’utilisateur la consulte, **alors** le ticket restitue les noms, prix et quantités appliqués à cette vente.
3. **Étant donné** qu’une vente est soumise plusieurs fois après une perte réseau, **alors** elle n’est pas comptée ni débitée plusieurs fois.

### US2 — Continuer à vendre sans réseau (P1)

Le caissier peut continuer à enregistrer des opérations hors connexion ; elles sont conservées sur l’appareil puis envoyées lorsque le réseau revient.

**Test indépendant** : couper le réseau, créer plusieurs ventes, fermer et rouvrir l’application, rétablir le réseau et vérifier leur synchronisation unique.

1. **Étant donné** une coupure réseau, **quand** une vente est finalisée, **alors** elle reste durablement en attente sur l’appareil.
2. **Étant donné** des ventes en attente, **quand** la connexion revient, **alors** leur envoi reprend sans intervention ou avec une action explicite et leur état est visible.
3. **Étant donné** un prix ou un produit qui a changé depuis la dernière synchronisation, **alors** le ticket garde ses instantanés et un responsable doit confirmer explicitement leur enregistrement ; la validation est auditée.

### US3 — Tenir un stock cohérent (P1)

Le responsable consulte les quantités, corrige le stock avec justification et est alerté des seuils bas ou des ruptures.

**Test indépendant** : vendre, corriger, retourner un produit et comparer le stock et l’historique des mouvements.

### US4 — Gérer les clients (P1)

L’équipe crée et recherche des fiches clients, les associe aux ventes et consulte l’historique d’achats.

**Test indépendant** : créer un client, l’associer à une vente, puis retrouver cette vente depuis sa fiche après redémarrage.

### US5 — Consulter, rembourser et analyser les ventes (P1)

Le responsable filtre les ventes, consulte les reçus, enregistre des annulations ou remboursements traçables et consulte des rapports calculés sur les données enregistrées.

**Test indépendant** : filtrer une période, vérifier ses totaux, rembourser une vente et constater les conséquences dans l’historique et les indicateurs.

### US6 — Administrer les utilisateurs et établissements (P1)

Le propriétaire gère son entreprise, ses établissements, ses utilisateurs, leurs rôles et les accès associés.

**Test indépendant** : créer un utilisateur et un établissement, attribuer un rôle, puis vérifier les accès autorisés et refusés ainsi que l’isolation des données.

### US7 — Gérer le service en salle et en cuisine (P1 pour les commerces concernés)

Le personnel ouvre une commande sur une table, transmet les articles en cuisine, suit leur préparation et clôture la commande avec un paiement.

**Test indépendant** : créer une commande, la faire évoluer dans l’écran cuisine, puis la clôturer et la retrouver dans les ventes.

1. **Étant donné** un établissement de restauration, **quand** le personnel ouvre une table et ajoute des articles, **alors** la commande ouverte et les quantités restent disponibles après redémarrage et sur les autres appareils.
2. **Étant donné** des articles envoyés en cuisine, **quand** l’équipe suit leur état, **alors** les transitions sont persistées, historisées et visibles sur les écrans cuisine.
3. **Étant donné** une commande ouverte, **quand** le serveur confirme son encaissement, **alors** une vente, son paiement, ses mouvements de stock et la clôture de la commande sont enregistrés dans une seule transaction.

### US8 — Suivre les sessions de caisse et les achats (P2)

Le gérant suit l’ouverture et la clôture de caisse, les mouvements d’espèces, les fournisseurs, les achats et la réception des marchandises.

**Test indépendant** : ouvrir une session, enregistrer ventes et mouvements, la clôturer et rapprocher le solde attendu ; réceptionner ensuite un achat et vérifier l’évolution du stock.

1. **Étant donné** une session ouverte, **quand** des ventes en espèces et des entrées/sorties sont enregistrées, **alors** le solde attendu est calculé à partir du fond initial, des paiements en espèces approuvés et des mouvements tracés.
2. **Étant donné** une session ouverte, **quand** le gérant saisit le montant compté à la clôture, **alors** le montant attendu, le montant compté et l’écart sont conservés sans permettre une seconde session ouverte pour le même établissement.
3. **Étant donné** un achat brouillon rattaché à un fournisseur et à des produits, **quand** le gérant le réceptionne, **alors** le stock est augmenté et les mouvements de réception sont historisés une seule fois.

### US9 — Intégrer les périphériques et obligations métier (P3)

L’application prend en charge les reçus imprimés et les intégrations fiscales ou comptables retenues après validation des contraintes locales.

**Test indépendant** : imprimer un reçu de test sur un périphérique compatible et vérifier les exports/intégrations définis et approuvés.

## Exigences fonctionnelles

- **REQ-001** : Le système MUST enregistrer une vente avec ses lignes, les prix et noms appliqués, la remise, le total, le moyen de paiement, l’établissement et la date, de façon atomique et récupérable après redémarrage.
- **REQ-002** : Le système MUST conserver durablement les opérations hors ligne, synchroniser les éléments en attente et garantir qu’une même vente synchronisée plusieurs fois n’est appliquée qu’une fois.
- **REQ-003** : Le système MUST tenir à jour les quantités en stock et conserver les mouvements d’ajout, de vente, de correction et de retour.
- **REQ-004** : Le système MUST persister les fiches clients et permettre de les lier aux ventes sans perdre l’historique après redémarrage.
- **REQ-005** : Le système MUST fournir un historique filtrable, des remboursements/annulations traçables et des indicateurs de ventes calculés sur les données persistées.
- **REQ-006** : Le système MUST permettre l’administration des entreprises, établissements, utilisateurs et rôles, et appliquer les permissions et l’isolation des données à chaque opération.
- **REQ-007** : Pour les profils de restauration, le système MUST persister les commandes de table et les tickets cuisine ainsi que leurs états jusqu’à leur clôture.
- **REQ-008** : Le système MUST permettre de rapprocher les sessions de caisse et de suivre les fournisseurs, achats et réceptions de stock.
- **REQ-009** : Le système MUST permettre l’impression réelle des reçus et les intégrations fiscales/comptables retenues après validation des exigences applicables.
- **REQ-010** : Le système MUST respecter le décret 2019-1126 : journal inaltérable et numéroté des ventes, remboursements, copies et formations ; mentions obligatoires et QR code sur le ticket ; rapport quotidien de clôture ; traces et alarmes ; transmission au module de données fiscales homologué. Le détail est dans [fiscalite-nacef.md](./fiscalite-nacef.md).

## Entités concernées

- **Vente** : établissement, date, devise, statut, sous-total, remise, total et libellé client au moment de la vente.
- **Ligne de vente** : produit associé si disponible, nom/prix instantanés, quantité et montant de ligne.
- **Paiement** : vente, montant, moyen et statut.
- **Remboursement** : vente unique, montant intégral, motif, responsable et date ; associé à un retour de stock idempotent.
- **Client** : coordonnées et historique de ventes.
- **Mouvement de stock** : produit, variation, motif, date et utilisateur.
- **Utilisateur et rôle** : compte d’accès d’une entreprise, établissement par défaut et rôles portant les permissions configurées.
- **Établissement** : unité de travail rattachée à une seule entreprise, sélectionnée dans le périmètre d’authentification.
- **Commande de salle** et **ticket cuisine** : table, lignes, états et horodatages.
- **Session de caisse** : établissement, fond initial, paiements affectés, mouvements d’espèces, montant attendu/compté et écart à la clôture.
- **Fournisseur**, **achat** et **lignes d’achat** : identité fournisseur, établissement, quantités et coûts instantanés ; la réception applique les entrées de stock de façon idempotente.
- Les tables de départ (T1–T6 et Terrasse 1–2) sont créées pour un établissement de restauration lors de son premier chargement ; les propriétaires/gérants peuvent ajouter des tables.
- Les écrans salle et cuisine rafraîchissent les données persistées toutes les 10 secondes. L’ouverture, la modification, l’envoi cuisine et la clôture nécessitent une connexion au serveur ; une erreur réseau laisse la commande ouverte.
- **Session de caisse**, **fournisseur** et **achat** : ouverture/fermeture, rapprochement et réceptions.

## Hypothèses et décisions différées

- PostgreSQL reste la source de données serveur.
- Le premier lot enregistre un seul moyen de paiement par vente, comme l’interface actuelle.
- En ligne, le serveur confirme que les instantanés du ticket correspondent au catalogue courant. Hors ligne, le ticket conserve le nom et le prix présents dans le catalogue local ; si celui-ci a changé ou si un produit a été supprimé, la vente reste en attente jusqu’à validation explicite par un responsable. Le serveur enregistre l’identifiant du responsable ayant confirmé l’instantané.
- Le premier lot conserve un instantané du nom client fourni par la caisse ; la relation à une fiche client persistée vient avec REQ-004.
- Le suivi du stock est facultatif par produit. Son seuil d’alerte configurable vaut 5 unités par défaut ; toute correction de quantité requiert une justification et vérifie que le stock affiché n’a pas changé entre-temps.
- La première version prend en charge les remboursements intégraux uniquement, réservés aux rôles manager/owner et avec motif obligatoire ; le remboursement partiel reste différé.
- La gestion des utilisateurs et des établissements est limitée à l’entreprise portée par la session. Seul un propriétaire peut attribuer les rôles propriétaire/gérant, modifier les paramètres d’entreprise ou retirer le dernier rôle propriétaire.
- Les règles fiscales, la conservation des données et les permissions comptables demandent une validation métier avant leur réalisation.

## Critères de succès mesurables

- **SC-001** : Pour chaque vente finalisée en ligne, 100 % des lignes, quantités, prix, remises, total et paiement sont retrouvés après redémarrage.
- **SC-002** : La répétition de la synchronisation d’une vente ne crée ni vente ni mouvement de stock supplémentaire.
- **SC-003** : Le mode hors ligne permet de retrouver après fermeture/réouverture toutes les opérations en attente et de les synchroniser une seule fois après reconnexion.
- **SC-004** : Les totaux des rapports correspondent aux ventes terminées, hors remboursements, de la période sélectionnée et sont vérifiables à partir des tickets.
- **SC-005** : Un utilisateur d’une entreprise ne peut consulter ni modifier des données appartenant à une autre entreprise.

## Liste de vérification qualité

- [x] Tous les besoins sont identifiés par REQ-XXX séquentiels et uniques.
- [x] Chaque parcours dispose d’un test indépendant et d’exemples d’acceptation.
- [x] Le périmètre distingue les fonctions présentes des fonctions à réaliser.
- [x] Les critères de succès sont vérifiables et orientés utilisateur.
- [x] Les décisions métier encore nécessaires sont explicitement différées.
