# Version de test en ligne (Render, offre gratuite)

Ce déploiement sert à essayer la solution depuis n'importe quel appareil. Il ne
remplace pas l'installateur Windows (`deployment/windows`), qui reste inchangé.

Le fichier `render.yaml`, à la racine, décrit un seul service web (API et
back-office à la même adresse) et une base PostgreSQL 17.

## Mise en ligne

1. Pousser la branche sur GitHub.
2. Créer un compte sur <https://render.com>, de préférence avec GitHub.
3. **New → Blueprint**, choisir le dépôt `mox-caisse` et la branche à publier.
4. Render demande `DEMO_PASSWORD` : choisir un mot de passe d'au moins
   10 caractères. C'est celui de tous les comptes de démonstration. Ne pas
   reprendre celui du projet : le dépôt est public.
5. **Apply**, puis attendre la fin de la construction.
6. Ouvrir l'adresse affichée par Render (`https://….onrender.com`).

| Adresse       | Contenu                    |
| ------------- | -------------------------- |
| `/`           | Back-office et caisse web  |
| `/api/health` | État du serveur            |
| `/api/docs`   | Documentation de l'API     |

Chaque `git push` sur la branche publiée redéploie le service. Les tables sont
mises à jour et les données de démonstration ne sont chargées que si la base est
vide. Changer `DEMO_PASSWORD` ensuite ne modifie donc pas les comptes existants.

## Application mobile

Avant de lancer Expo ou de construire l'application :

```powershell
$env:EXPO_PUBLIC_API_URL = "https://ADRESSE-RENDER.onrender.com/api"
```

## Limites de l'offre gratuite

- Mise en veille après 15 minutes sans visite ; le réveil prend environ une minute.
- La base **expire 30 jours après sa création**, puis est supprimée 14 jours plus
  tard. Elle n'a aucune sauvegarde et une seule base gratuite est permise par espace.
- Les photos de produits envoyées sont perdues à chaque redémarrage ou mise en veille.
- La transmission fiscale ne tourne pas pendant la veille.

Ne pas y enregistrer de vraies ventes : le journal fiscal doit être conservé, et
cette base est temporaire.
