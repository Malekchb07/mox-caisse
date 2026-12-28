# Connexions : relier MoxCaisse à d'autres outils

Écran **Connexions** du back-office, réservé au propriétaire. Trois usages :

1. un outil externe lit la caisse ou lui envoie des commandes, avec une **clé que vous créez** ;
2. la caisse **prévient** un outil externe, avec la clé que cet outil vous donne ;
3. **Claude** répond à vos questions sur le magasin, avec votre clé Claude.

Un outil sur Internet n'atteint que la version en ligne de la caisse, pas celle installée
sur un PC du magasin. Les envois de la caisse vers un outil marchent dans les deux cas,
si le PC a Internet.

## 1. Clés d'accès et API

La clé s'affiche une fois ; seule son empreinte est gardée. Elle porte des droits choisis,
vaut pour un seul établissement, peut expirer et se retire d'un clic. Elle n'ouvre que
`/v1` et `/mcp`, jamais les pages internes. Limite : 120 appels par minute.

Adresse de base : `https://<votre-adresse>/api/v1` en ligne, `http://<pc>:3000/v1` en local.

```sh
curl -H "X-Api-Key: $MOXCAISSE_KEY" https://ma-caisse.example/api/v1/products?search=café
```

`Authorization: Bearer <clé>` marche aussi. Montants en dinars, dates `AAAA-MM-JJ` à Tunis.

| Demande | Droit | Contenu |
| --- | --- | --- |
| `GET /v1` | aucun | Droits de la clé et format exact de chaque demande |
| `GET /v1/products` | `products:read` | Articles et prix du moment ; stock avec `stock:read` |
| `GET /v1/stock/low` | `stock:read` | Articles au seuil d'alerte |
| `GET /v1/reports/sales` | `sales:read` | Ventes par article, famille, caisse, heure ou jour ; marge avec `costs:read` |
| `GET /v1/orders` | `orders:read` | Commandes ; coordonnées avec `customers:read` |
| `GET /v1/delivery-zones` | `orders:write` | Zones et frais de livraison |
| `POST /v1/orders` | `orders:write` | Envoie une commande |
| `POST /v1/orders/:externalId/cancel` | `orders:write` | Annule une commande non préparée |

```json
{
  "externalId": "MP-1001",
  "name": "Client d'essai",
  "phone": "20 111 222",
  "method": "pickup",
  "items": [{ "productId": 12, "quantity": 2 }],
  "expectedTotal": 24.5
}
```

- `externalId` est le numéro de la commande dans l'outil. Renvoyer le même ne crée pas de doublon.
- Le magasin accepte ou refuse la commande dans « Commandes ». Rien n'est encaissé par l'API.
- Le prix est celui de la caisse ; `expectedTotal`, facultatif, fait refuser un écart (409).
- Une commande sans stock suffisant est refusée (409). `available` déduit déjà les commandes à préparer.

## 2. Outils prévenus par la caisse

L'outil reçoit un `POST` JSON `{ "type", "timestamp", "data" }` :

- `order.changed` : une commande est arrivée ou a changé d'état ;
- `products.changed` : prix, fiche ou stock modifié, 100 articles au plus par avis.

L'avis part en quelques secondes et porte l'état au moment de l'envoi. Il ne contient jamais
les coordonnées d'un client. En cas d'échec, cinq nouveaux essais sur une quinzaine d'heures. Un même
avis peut arriver deux fois : `webhook-id` permet de le reconnaître.

La clé de l'outil part dans `Authorization: Bearer` ou `X-Api-Key`. Chaque envoi est signé au
format [Standard Webhooks](https://www.standardwebhooks.com/).

Une promotion qui commence ou finit, et un article supprimé, ne déclenchent pas d'avis :
relire `GET /v1/products` une fois par jour.

## 3. Claude

**Depuis Claude** : ajouter un connecteur personnalisé avec l'adresse `…/api/mcp`, et l'en-tête
`Authorization` valant `Bearer <clé>`. Claude ne voit que ce que la clé permet.
Avec Claude Code :

```sh
claude mcp add --transport http moxcaisse https://ma-caisse.example/api/mcp --header "Authorization: Bearer $MOXCAISSE_KEY"
```

**Depuis la caisse** : onglet « Claude », avec une clé créée sur platform.claude.com, facturée
par Anthropic. La clé est vérifiée puis chiffrée. Claude (modèle `claude-opus-5-6`) lit articles,
stocks, ventes, marges et commandes, sans coordonnées de client, et ne modifie rien. Ce modèle
demande une conservation des données de 30 jours chez Anthropic. S'il refuse une question,
un autre modèle Claude la reprend. Le nombre de questions par jour est limité.

## Protection

- Clés d'outils, clé Claude et secrets de signature chiffrés avec `JWT_SECRET` : s'il change, les ressaisir.
- Une clé d'outil enregistrée est oubliée si l'adresse change de serveur.
- Adresses `https` seulement, jamais une adresse interne, sauf avec `ALLOW_LOCAL_SERVICES=1`.
- Création, retrait et commandes reçues figurent dans « Journal des actions », sans aucun secret.

Limites : pas de connecteur propre à une marketplace donnée, pas de modification d'articles
par l'API, pas de connexion OAuth.
