# Conventions de nommage

## Généralités

- Utiliser `camelCase` pour les variables et fonctions.
- Utiliser `PascalCase` pour les classes, types, interfaces et composants React.
- Utiliser `kebab-case` pour les fichiers de configuration et les dossiers de modules.
- Utiliser `SCREAMING_SNAKE_CASE` pour les constantes globales.

## Implémentation

### Backend (NestJS)

- Modules : `auth`, `users`, `sales`, `products`
- Services : `AuthService`, `SalesService`, `InventoryService`
- Controllers : `AuthController`, `SalesController`
- DTO : `CreateUserDto`, `UpdateProductDto`
- Entities : `User`, `Product`, `Branch`

### Web / React

- Composants : `Button`, `Sidebar`, `PosScreen`
- Hooks : `useAuth`, `useSession`, `useOfflineSync`
- Stores : `useAuthStore`, `useCartStore`

### Mobile / React Native

- Screens : `LoginScreen`, `PosScreen`, `OrderSummary`
- Hooks : `useOfflineQueue`, `useBarcodeScanner`
- Stores : `useSaleStore`, `useSyncStore`

## Git / Qualité

- Commits : `feat(scope): message`, `fix(scope): message`, `chore(scope): message`
- Branches : `feature/pos-module`, `fix/auth-refresh-token`
- PR et code review obligatoires.
