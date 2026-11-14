# Installation locale Windows

Ce kit prépare le PC Windows du commerce comme serveur local Caisse POS. Il installe l’API et le back-office, mais utilise une instance PostgreSQL déjà installée. Les clients mobiles et les autres ordinateurs du réseau se connectent à l’adresse LAN de ce PC. Aucun accès Internet n’est nécessaire au fonctionnement quotidien après l’installation ; la première installation télécharge Node.js si nécessaire et les dépendances npm.

## Préparer la clé USB

Copiez le dépôt complet sur la clé USB. Le dossier doit contenir `package-lock.json`, `apps/`, `packages/` et `deployment/windows/`.

## Installer sur le PC serveur

1. Installez PostgreSQL et créez une base dédiée à Caisse POS. Gardez le port, le nom de base et les identifiants à portée de main.
2. Connectez le PC au réseau local du commerce et insérez la clé.
3. Ouvrez PowerShell **en tant qu’administrateur**, puis exécutez :

   ```powershell
   Set-ExecutionPolicy -Scope Process Bypass
   & "E:\deployment\windows\Install-Caisse.ps1"
   ```

   Remplacez `E:` par la lettre de la clé USB. La procédure demande l’URL complète de PostgreSQL ; le mot de passe n’est pas affiché à l’écran. Elle copie l’application dans `C:\Program Files\CaissePOS`, applique le schéma Prisma sans option de suppression de données, protège le fichier de configuration et crée les tâches de démarrage de l’API et du back-office.

4. Le navigateur s’ouvre sur `http://localhost:4173`. Les appareils du même réseau Wi-Fi peuvent ouvrir `http://<IP-LAN-DU-PC>:4173`.
5. Pour vérifier ou diagnostiquer le serveur, consultez `C:\ProgramData\CaissePOS\logs\backend.log` et `web.log`. L’API répond à `http://localhost:3000/health`.

Les tâches démarrent à l’ouverture de session Windows de l’utilisateur qui a lancé l’installation. L’ordinateur serveur doit rester allumé et connecté au réseau local. Le pare-feu n’autorise les ports 3000 et 4173 que sur le profil réseau privé.

## Réinstaller ou mettre à jour

Relancez le même script depuis la version du dépôt souhaitée. Il conserve la configuration PostgreSQL existante si vous répondez « O » à la demande de nouvelle configuration. Les données PostgreSQL et les photos sont conservées hors des fichiers applicatifs.

## Limites de cette première version

- Ce kit PowerShell est l’installateur initial ; il ne s’agit pas encore d’un fichier `.exe` signé.
- L’installation nécessite un accès Internet pour télécharger Node.js et les paquets npm si ceux-ci ne sont pas déjà en cache.
- Les ventes mobiles ne sont pas encore mises en file persistante sur SQLite lorsqu’un appareil ne peut plus joindre le serveur local. La continuité en cas de coupure Internet fonctionne tant que le PC serveur et le réseau local restent disponibles.
- La réplication de la base locale vers un serveur cloud et la distribution signée Android/iOS restent des étapes distinctes.
