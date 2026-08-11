# Architecture proposée

## 1. Vision produit

Le système est une plateforme SaaS POS multi-tenant, conçue pour fonctionner sur des environnements hautement mobiles, très peu connectés et avec une forte exigence de vitesse d’exécution. Les besoins du marché tunisien imposent un modèle qui permet de démarrer dans un contexte local, puis de synchroniser en arrière-plan dès que la connectivité est rétablie.

## 2. Choix de conception

### Monorepo

Le monorepo centralise les applications, les paquets partagés et les outils de validation. Il permet :
- une vraie homogénéité des types partagés ;
- une évolution coordonnée des packages UI, utils et modèles ;
- une meilleure gouvernance des dépendances, notamment pour le POS multi-apps.

### Backend NestJS + Prisma + PostgreSQL

- NestJS apporte une architecture modulaire, DI native, validation et documentation Swagger.
- Prisma centralise la couche d’accès données et permet de changer de moteur SQL plus tard sans casser les services.
- PostgreSQL est le moteur de référence pour le SaaS, avec support solide du multi-tenant, des transactions, des agrégations et de la croissance.

### Mobile React Native + Expo

- Expo accélère la livraison sur Android et simplifie la maintenance si le besoin matériel est léger.
- Si l’intégration imprimante, fingerprint, scanner ou périphériques spécifiques devient nécessaire, le projet bascule proprement vers React Native CLI/bridges dédiés, sans impacter la stratégie applicative globale.

### Web React + Vite + PWA

- Vite offre une expérience de build rapide et un bon équilibre entre DX et performance.
- Le PWA permet au navigateur PC/Windows/Mac d’être alimenté d’un mode “app-like”, avec meilleur accès hors ligne.
- L’interface web est pensée comme une sur-couche d’administration et de caisse hors-ligne lors de la phase de pilotage.

## 3. Offline First

Le principe de conception est :

1. Les opérations de vente sont journalisées localement.
2. L’application enregistre les événements dans une base SQLite locale.
3. Chaque opération est transformée en queue de synchronisation.
4. La synchronisation démarre automatiquement dès que la connexion revient.
5. Le système garantit une tolérance aux coupures réseau sans perte de ventes.

Cette approche évite la dépendance au réseau pendant le flux de caisse, ce qui est critique pour le marché des points de vente.

## 4. Multi-tenant

Chaque entreprise cliente possède :
- ses utilisateurs ;
- ses branches ;
- ses caisses ;
- ses produits ;
- ses clients ;
- ses paramètres ;
- ses données de vente.

Les frontières sont gardées par le schéma d’authentification, l’ID de tenant et les règles de couche service. Les ACL et les permissions sont agrégées en profondeur dans le backend.

## 5. Intégration fiscale future

L’intégration avec les systèmes fiscaux tunisiens doit être faite par un module adapter séparable :
- `Payments`
- `Fiscal Integration`
- `Sync Outbox`
- `Invoice/Receipt` events

Cela permet d’insérer un adaptateur fiscal sans remodeler le cœur métier.

## 6. Modules prioritaires

Le cœur métier est découpé en modules de responsabilité claire :
- Authentication
- Users
- Roles
- Permissions
- Companies
- Branches
- Cash Registers
- Products
- Categories
- Inventory
- Suppliers
- Customers
- Purchases
- Sales
- Payments
- Expenses
- Reports
- Dashboard
- Settings
- Restaurant
- Kitchen Display
- Notifications
- Synchronization
- Audit Logs
- Subscriptions

## 7. Sécurité

- JWT pour l’authentification des sessions.
- Refresh token rotatif.
- BCrypt pour le hashage des mots de passe.
- Helmet, rate limiting, validation DTO et audit logs côté backend.
- Contrôle d’accès au niveau RBAC + policy + périmètre d’entreprise.

## 8. Design System

La UI cible un design minimaliste, tactile et rapide :
- boutons volumineux ;
- palette principale : bleu, blanc, gris, vert succès, rouge erreur ;
- police Inter ;
- composants réutilisables dans `packages/ui`.

La priorité est la vitesse de manipulation lors du passage caisse.
