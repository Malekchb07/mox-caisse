# Intégration dans le projet Vergers_Des_Valloni-res

## 1. Installer les dépendances de navigation et de photos

```bash
npm install @react-navigation/native @react-navigation/native-stack @react-navigation/bottom-tabs \
  react-native-screens react-native-safe-area-context react-native-gesture-handler --legacy-peer-deps
```

Installer aussi le sélecteur d’images correspondant à la version Expo du projet :

```bash
npx expo install expo-image-picker
```

Puis réinstaller les Pods iOS :

```bash
cd ios && rm -rf Pods Podfile.lock && pod install --repo-update
```

## 2. Copier les fichiers

- Copier le dossier `src/` entier à la racine du projet (à côté de `lib/`, `ios/`, `android/`).
- Remplacer le `App.tsx` existant à la racine par celui fourni ici (il importe `./src/...` et suppose que `./lib/api.ts` exporte `loginToBackend(companyCode, email, password)` et `createSale(payload, token)`). L’écran de connexion vérifie le code d’établissement via `GET /auth/branding/:companyCode`.

## 3. Structure créée

```
App.tsx                          (nouveau point d'entrée : Providers + navigation)
src/
  types/index.ts                 (types partagés : Product, CartItem, SaleRecord, Client...)
  data/mockData.ts                (données de démo, à remplacer plus tard par de vrais appels API)
  theme/styles.ts                 (couleurs et styles partagés entre tous les écrans)
  context/AuthContext.tsx         (login/logout, remplace l'état local de l'ancien App.tsx)
  context/DataContext.tsx         (catalogue distant et données de démonstration locales)
  navigation/
    types.ts                      (typage des routes)
    RootNavigator.tsx              (stack racine : Login <-> Main)
    MainTabNavigator.tsx           (tabs : Caisse, Produits, Historique, Rapports, Clients, Réglages)
  screens/
    LoginScreen.tsx
    POSScreen.tsx                  (écran de caisse, équivalent à l'ancien écran principal)
    products/ProductsListScreen.tsx
    products/ProductFormScreen.tsx
    sales/SalesHistoryScreen.tsx
    sales/SaleDetailScreen.tsx
    reports/ReportsScreen.tsx
    clients/ClientsListScreen.tsx
    clients/ClientFormScreen.tsx
    settings/SettingsScreen.tsx
```

## 4. Points à savoir

- **Adresse du backend en développement** : l'application utilise `EXPO_PUBLIC_API_URL` si elle est définie. Sinon, elle prend l'adresse de l'hôte Expo et utilise le port `3000`. Sur un téléphone physique, le mobile et l'ordinateur qui exécute le backend doivent être sur le même réseau Wi-Fi. Si Expo passe par un tunnel ou si le backend est sur un autre hôte, créez `apps/mobile/.env.local` avec `EXPO_PUBLIC_API_URL=http://<IP-LAN-DU-BACKEND>:3000`, puis redémarrez Expo. `localhost` ne désigne pas le Mac depuis un téléphone physique.
- **Code établissement** : le nom de l'entreprise affiché avant connexion est recherché à partir de `Company.code`. Définissez un code unique pour chaque entreprise ; les codes du seed sont `cafe-medina`, `boutique-elissa` et `epicerie-centrale`. Après ajout du champ au schéma Prisma, appliquez le schéma et rechargez le seed avant de tester.
- **Produits et photos** : le catalogue et ses opérations CRUD sont chargés depuis le backend et persistés par entreprise dans PostgreSQL. Les photos sont téléversées au backend et servies sous `/uploads/products` afin que les appareils connectés les partagent. Après ajout du modèle `Product`, appliquez le schéma et le seed (`npm --workspace apps/backend run db:push` puis `npm --workspace apps/backend run db:seed`). Configurez `PRODUCT_IMAGES_DIR` vers un stockage persistant partagé en production ; le répertoire local par défaut convient au développement seulement.
- **Clients et données de démonstration** : les clients, l’historique de démonstration et les tables de l’application mobile ne sont pas encore tous persistés par l’API ; certains restent en mémoire ou sont initialisés à partir de données d’exemple.
- **Sélecteur de photos natif** : après ajout de `expo-image-picker`, reconstruisez le client natif iOS/Android pour inclure le module et les permissions de galerie.
- **Vente (`POSScreen`)** : continue d'appeler `createSale(payload, token)` de `lib/api.ts` exactement comme avant.
- **Synchronisation** : le bouton dans `SettingsScreen.tsx` est un placeholder (`TODO`) — à brancher sur votre futur endpoint de sync.
- **Icônes des tabs** : emojis simples pour éviter une dépendance supplémentaire (`react-native-vector-icons`). Remplaçables facilement si vous préférez de vraies icônes.
