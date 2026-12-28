# Installation locale Windows

## Installateur hors ligne (recommandé) : `CaissePOS-Setup.exe`

Un seul fichier à copier sur une clé USB. Il installe sur n'importe quel PC Windows 10/11 64 bits, **sans Internet ni droits administrateur** :

- le serveur de caisse et le back-office ;
- Node.js (embarqué) ;
- une base PostgreSQL 17 propre au PC (port 55432, accessible seulement depuis ce PC, mot de passe aléatoire) ;
- des raccourcis : « Caisse POS » (bureau, menu Démarrer), « Arrêter Caisse POS », « Désinstaller Caisse POS ».

Les données de démonstration sont proposées (réponse O). Le dossier d'installation est `%LOCALAPPDATA%\CaissePOS` : l'application et, dans `data\`, la base, les journaux et la configuration. Relancer un installateur plus récent met l'application à jour sans toucher aux données. Avant de modifier la base, il l'enregistre dans `data\sauvegardes\caisse-avant-mise-a-jour-<date>.dump` et relit la liste du contenu ; si la sauvegarde échoue, la base n'est pas modifiée. Quand la caisse est allumée, elle fait aussi une sauvegarde par jour dans ce dossier. Ces sauvegardes restent sur le même PC : copiez-les ailleurs (« Exploitation » → « Sauvegardes » → « Télécharger »). « Restaurer une sauvegarde », dans le menu Démarrer, remet la base dans l'état d'un fichier, sur ce PC ou sur un autre ; la base remplacée est gardée sous un autre nom et dans un fichier. Une installation interrompue reprend où elle s'est arrêtée. La désinstallation conserve `data\` (journal fiscal à conserver).

**Construire l'installateur** (sur le PC de développement, PostgreSQL 17 installé dans `C:\Program Files\PostgreSQL\17`, ou indiqué par `PG_HOME`) :

```powershell
node deployment/windows/build-setup.mjs            # crée deployment/windows/out/CaissePOS-Setup.exe
node deployment/windows/build-setup.mjs --out E:\  # et le copie sur la clé avec LISEZMOI.txt
```

`--package-only` reconstruit l'exécutable à partir du dossier `out/CaissePOS` déjà préparé. L'exécutable n'est pas signé : Windows SmartScreen demande « Informations complémentaires → Exécuter quand même ».

**Limites** : chaque PC a sa propre base (pas de partage des ventes entre PC) ; le pare-feu n'est pas ouvert automatiquement (une tablette du même Wi-Fi a besoin des ports 3000 et 4173 ouverts sur le PC).

## Installation serveur avec PostgreSQL existant (ancienne méthode)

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
