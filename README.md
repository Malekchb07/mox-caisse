# Caisse POS SaaS

Monorepo de référence pour une plateforme POS SaaS destinée au marché tunisien.

## Architecture cible

- `apps/backend`: service NestJS expose API, RBAC, Prisma, JWT, refresh token, audits et sync.
- `apps/web`: application web React + Vite + PWA pour administration et caisse en navigateur.
- `apps/mobile`: application mobile React Native + Expo/CLI pour tablette, smartphone et usage offline-first.
- `packages/shared`: logique de partage entre apps.
- `packages/types`: modèles TypeScript partagés.
- `packages/ui`: design system réutilisable.
- `packages/utils`: utils transverses.

## Principes d'architecture

1. Multi-tenant à l'échelle des entreprises et branches.
2. SQLite local côté mobile et web offline pour journaux de vente.
3. File de synchronisation avec re-synchronisation automatique.
4. Prisma comme unique couche d'accès DB pour garder l'abstraction portable.
5. Design system tactile, accessible et orienté performance.

## Roadmap

L'architecture est mise en place avant l'écriture du code métier pour garantir un produit stable et maintenable.
