# MoxCaisse

**MoxCaisse** est une application de point de vente (POS) destinée aux commerces tunisiens. Elle vise à réunir dans un même outil l’encaissement, le suivi des ventes et la gestion quotidienne d’un établissement. Les profils ciblés comprennent notamment les épiceries, supérettes, boutiques, cafés, restaurants, fast-foods et pâtisseries. La devise métier utilisée est le dinar tunisien (TND).

Le dépôt est organisé en monorepo : il rassemble l’application mobile, l’API backend et des packages TypeScript partagés. Le projet évolue vers une plateforme multi-entreprises et multi-établissements, avec des écrans adaptés au type de commerce et au rôle de l’utilisateur.

## Objectifs

- Accélérer les opérations de vente grâce à une interface pensée pour une utilisation tactile.
- Regrouper les ventes, paiements, clients et informations de caisse.
- Adapter l’expérience aux commerces de détail et aux métiers de la restauration.
- Séparer les données et les utilisateurs par entreprise et établissement.
- Permettre à terme la continuité d’activité en cas de réseau indisponible, puis la synchronisation des opérations.

## Fonctionnalités de l’application mobile

### Connexion et espace de travail

L’utilisateur se connecte à l’API. La session renvoie les informations de l’utilisateur, de son entreprise, de son établissement, de ses rôles et des modules auxquels il a accès. L’écran d’arrivée et les onglets proposés sont adaptés à ce profil.

Les rôles prévus dans le modèle partagé incluent propriétaire, gérant, caissier, serveur, vendeur, cuisine et comptable. Les types de commerce couvrent notamment café, restaurant, fast-food, pâtisserie, boutique, drugstore, épicerie, supérette et commerce de détail.

### Caisse et encaissement

Le parcours de caisse permet de :

- rechercher un produit par son nom ou son code-barres ;
- ajouter des produits au panier et ajuster les quantités ;
- contrôler le stock disponible lorsqu’il est renseigné ;
- appliquer une remise en montant ou en pourcentage ;
- associer un client à la vente ;
- choisir un paiement en espèces, par carte ou par mobile ;
- saisir le montant reçu en espèces et calculer la monnaie à rendre ;
- confirmer la vente et afficher son reçu.

Les indicateurs de l’écran de caisse affichent également le nombre de ventes du jour et le chiffre d’affaires correspondant.

### Produits et clients

Le catalogue des produits est enregistré par entreprise dans PostgreSQL et chargé par les appareils connectés. Les écrans de gestion permettent d’ajouter, modifier ou supprimer un produit, avec son nom, son prix, son code-barres, sa catégorie, son stock et une photo facultative. Une image peut être choisie dans la galerie, remplacée ou supprimée ; elle est téléversée au backend et affichée dans la caisse et le catalogue des produits sur les autres appareils.

Les images sont servies par le backend sous `/uploads/products`. En déploiement, configurez `PRODUCT_IMAGES_DIR` vers un stockage persistant partagé entre les instances du backend ; le stockage local par défaut convient au développement, mais ne synchronise pas les fichiers entre plusieurs serveurs et peut être éphémère dans certains environnements cloud.

Le back-office web propose un tableau de bord avec le chiffre d’affaires et les ventes du jour, une tendance sur sept jours et des alertes de stock. Il comprend également un catalogue produit avec recherche et opérations de création, modification et suppression, ainsi qu’un historique des ventes filtrable par période.

La gestion des clients permet de rechercher et de consulter des fiches, ainsi que d’ajouter ou de modifier des coordonnées. Un client peut être sélectionné au moment de la vente.

### Historique et rapports

L’application comprend des écrans pour consulter les ventes et leurs détails, ainsi que des rapports filtrés par période. Les indicateurs et regroupements présentés comprennent :

- le chiffre d’affaires, le nombre de ventes et le ticket moyen ;
- les remises et les ventes remboursées ;
- la répartition des montants par moyen de paiement ;
- les ventes par heure ;
- les produits les plus vendus ;
- les produits dont le stock est faible ou épuisé.

### Salle et cuisine

Pour les activités de restauration, l’interface de salle permet de sélectionner une table, d’y composer une commande et d’envoyer les articles à préparer. La caisse peut ensuite clôturer la table et encaisser la commande.

L’écran cuisine affiche les tickets et leur ancienneté. Le statut d’un ticket peut évoluer de « reçu » à « en préparation », puis à « prêt ». Les profils orientés cuisine peuvent arriver directement sur cet écran.

### Réglages

L’écran de réglages présente le compte, l’entreprise, l’établissement et les rôles de l’utilisateur. Il permet aussi de lancer une nouvelle tentative de synchronisation des ventes en attente et de se déconnecter.

### Conformité fiscale (NACEF)

La caisse prépare l’obligation tunisienne de caisse enregistreuse (décret 2019-1126). Elle fournit :

- la TVA par produit (0, 7, 13 ou 19 %, prix TTC) ;
- des tickets numérotés sans trou par établissement, avec les mentions obligatoires et un QR code ;
- un journal fiscal inaltérable, chaîné par empreinte SHA-256 et protégé par PostgreSQL ;
- les remboursements et réimpressions émis comme nouveaux tickets ;
- les rapports X et Z quotidiens, la vérification d’intégrité, les traces et alarmes ;
- l’impression ESC/POS en 80 ou 58 mm.

Le back-office propose une page **Conformité fiscale**. La transmission officielle demande encore l’homologation NACEF du fournisseur. Voir [docs/fiscalite-nacef.md](docs/fiscalite-nacef.md).

## Architecture technique

```text
apps/
  backend/   API NestJS et accès aux données Prisma
  mobile/    Application React Native avec Expo
packages/
  types/     Types, rôles, profils et règles d’espace de travail partagés
  shared/    Espace prévu pour la logique partagée
  ui/        Espace prévu pour les composants d’interface partagés
  utils/     Espace prévu pour les utilitaires partagés
```

### Application mobile

L’application mobile utilise React Native, Expo et React Navigation. Son point d’entrée compose les fournisseurs d’authentification et de données avec la navigation racine. Les onglets sont ensuite affichés selon les modules disponibles pour la session.

Les écrans et composants sont regroupés sous `apps/mobile/src/`. Les appels réseau vers le backend sont définis dans `apps/mobile/lib/api.ts`.

### API backend

Le backend est construit avec NestJS. Les modules enregistrés dans l’application couvrent :

- l’authentification, avec une limite des tentatives de connexion ;
- les utilisateurs, rôles et permissions ;
- les entreprises et établissements, avec leur identité fiscale et le module de caisse ;
- les ventes, paiements et remboursements ;
- le journal fiscal (`fiscal`) ;
- la salle et la cuisine, les sessions de caisse, les achats ;
- la synchronisation.

En production, `JWT_SECRET` (32 caractères minimum) est obligatoire. `CORS_ORIGINS` restreint les origines autorisées, et `FISCAL_GATEWAY_URL` branche la passerelle de transmission fiscale. `BACKUP_DIR` et `PG_BIN_DIR` activent les sauvegardes quotidiennes et `ALLOW_LOCAL_SERVICES=1` permet une passerelle SMS du réseau local : l’installateur Windows les règle seul, à ne pas définir sur une version en ligne partagée. Changer `JWT_SECRET` oblige à saisir de nouveau les mots de passe de messagerie.

La validation des entrées est configurée au niveau global. La documentation Swagger est exposée à `/api/docs` lorsque le backend est lancé.

### Données

Prisma utilise PostgreSQL comme base de données de référence. Le schéma comprend les entreprises et établissements, les utilisateurs et leurs rôles, les permissions, les ventes, les paiements et une boîte d’envoi pour les événements de synchronisation. Les types métier communs et la résolution du profil d’espace de travail se trouvent dans `packages/types/`.

## État actuel et limites connues

Ce dépôt contient un prototype avancé sur le plan des écrans mobiles et une base backend modulaire. Il ne faut toutefois pas confondre les objectifs d’architecture avec les fonctionnalités déjà complètement intégrées :

- Les produits du catalogue sont persistés sur le backend. Les clients, ventes de démonstration et tables de l’application mobile sont encore initialisés à partir de données d’exemple et conservés dans l’état en mémoire.
- La caisse envoie les nouvelles ventes au backend. Si cet envoi échoue, l’application conserve localement la vente pendant la session avec un indicateur de synchronisation en attente ; les données métier de démonstration ne sont cependant pas toutes chargées ou sauvegardées par l’API.
- Une base de synchronisation et une boîte d’envoi existent côté backend, mais cela ne suffit pas à fournir un mode hors ligne durable et complet. Le fonctionnement offline-first décrit dans les documents d’architecture reste à finaliser.
- L’impression fonctionne depuis le navigateur (imprimante thermique Windows) et vers une imprimante réseau ESC/POS. Sur mobile, l’impression passe par une imprimante thermique Bluetooth BLE (la plupart des modèles 58/80 mm « double mode ») ; elle demande un build natif (`npm run android -w @caisse/mobile`) et ne fonctionne pas dans Expo Go. Les imprimantes uniquement Bluetooth classique ne sont pas encore prises en charge.
- La transmission à la plateforme du ministère des Finances n’est pas active : le protocole officiel NACEF n’est accessible qu’aux fournisseurs accrédités. Les tickets restent conservés et chaînés, et seront transmis dès que la passerelle sera configurée.
- Une vente enregistrée hors ligne n’obtient son ticket fiscal numéroté qu’à la synchronisation.
- Le back-office web fournit le tableau de bord, la gestion du catalogue et la consultation des ventes. Il couvre aussi le stock, les clients, les factures, la fidélité, les commandes et livraisons, les achats, les fournisseurs, les rapports, et l’exploitation : sauvegardes, journal des actions, messages et export comptable.
- Les abonnements et d’autres domaines évoqués dans l’architecture sont des pistes d’évolution, et non des fonctions à présumer entièrement opérationnelles.

## Lancer les applications

Les scripts racine permettent de démarrer séparément les applications :

```bash
# Installer les dépendances du monorepo
npm install

# Démarrer le back-office web, le mobile ou le backend séparément
npm run dev:web
npm run dev:mobile
npm run dev:backend
```

Le back-office Vite écoute par défaut sur `http://localhost:5173` et appelle l’API NestJS sur `http://localhost:3000`. Configurez `VITE_API_URL` dans `apps/web/.env.local` si l’API utilise une autre adresse. PostgreSQL est une dépendance distincte : son port (par exemple `5432` ou `5433`) est utilisé uniquement dans `DATABASE_URL` du backend ; le navigateur ne se connecte jamais directement à PostgreSQL. Vérifiez que le backend démarre sans erreur et que son endpoint `/health` répond avant de vous connecter au web.

Pour se connecter depuis un appareil mobile physique, celui-ci et l’ordinateur exécutant le backend doivent être joignables sur le même réseau ; au besoin, configurez `EXPO_PUBLIC_API_URL` dans l’environnement Expo. `localhost` sur un téléphone désigne le téléphone lui-même, pas l’ordinateur. Le lancement groupé `npm run dev` démarre les trois workspaces.

Pour installer le serveur local et le back-office sur un PC Windows depuis une clé USB, suivez le [guide d’installation Windows](deployment/windows/INSTALLER-USB.md). Cette première version utilise PostgreSQL installé séparément et requiert Internet pendant la préparation initiale.

Le backend propose également les commandes Prisma définies dans `apps/backend/package.json`, notamment pour générer le client, synchroniser le schéma avec la base et charger les données de démonstration. Le seed est réexécutable : il ajoute ou met à jour les enregistrements de démonstration sans supprimer les autres lignes. Il fournit notamment des utilisateurs, produits, clients, ventes de plusieurs moyens de paiement, un remboursement, des mouvements de stock, des commandes cuisine, des sessions de caisse et des achats.

L’écran de connexion mobile demande un **code d’établissement** afin d’afficher le nom de l’entreprise avant l’authentification. Ce code est enregistré dans `Company.code` ; configurez un code unique pour chaque entreprise. Le seed de démonstration utilise `cafe-medina`, `boutique-elissa` et `epicerie-centrale`. Après une mise à jour du schéma, exécutez `npm --workspace apps/backend run db:push`, puis `npm --workspace apps/backend run db:seed`. Les comptes de démonstration utilisent le mot de passe `Password123!` ; pour Café Medina, `proprietaire@caisse.com` donne accès à l’administration, `gerant@caisse.com` au back-office, et `serveur@caisse.com`/`cuisine@caisse.com` aux parcours salle et cuisine.

Le sélecteur de photos utilise `expo-image-picker`. Après son ajout, reconstruisez le client natif iOS/Android pour inclure le module et les permissions de galerie.

## Documentation complémentaire

- [Connexions : clés d’accès, API, marketplace et Claude](docs/connexions-api.md)
- [Architecture proposée](docs/architecture.md) : principes, objectifs offline-first, modèle multi-entreprise et évolutions envisagées.
- [Types d’espace de travail](packages/types/src/workspace.ts) : types de commerce, rôles, modules et règles d’accès à l’interface.
- [Guide d’intégration mobile](apps/mobile/README-INTEGRATION.md) : informations d’intégration et limites de certaines fonctionnalités.
