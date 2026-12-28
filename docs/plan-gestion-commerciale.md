# Plan — de la caisse à la gestion commerciale

**Date** : 2026-12-28. Complète [plan.md](./plan.md).

L'arborescence fonctionnelle fournie (grande distribution tunisienne) sert de
liste de besoins métier. Les écrans, les libellés, l'organisation et le code
restent les nôtres : on ne reproduit ni l'interface ni les données d'un autre
logiciel.

## Où en est la solution

| Domaine           | Existe                                                              | Manque principalement                                                                 |
| ----------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Fichier de base   | Articles (prix, TVA, code-barres, photo, catégorie), caisses, rôles | Familles et groupes, prix d'achat et marge, unités et poids, touches directes, modes de paiement libres |
| Stock             | Quantité par article, alertes, entrées, corrections, mouvements     | Stock par dépôt, transferts, inventaire, valorisation, stock à une date, production    |
| Achats            | Fournisseurs, achat brouillon puis réception                        | Commande, livraison, facture, retour, avoir, règlements, échéancier, retenue à la source |
| Ventes sur pièces | —                                                                   | Devis, commande, livraison, facture, avoir et leurs transformations                    |
| Clients           | Fiche simple, historique lié aux ventes                             | Matricule fiscal, solde, crédit, acomptes, fidélité, bons d'achat, conventions          |
| Caisse            | Ventes, tiroir, X, Z, plusieurs caisses, hors ligne mobile, journal fiscal | Retour partiel, paiement mixte, ticket restaurant, comptage par coupure, promotions, lots |
| Restauration      | Tables, commandes, cuisine                                          | —                                                                                     |
| Éditions          | Tickets et copies, rapports X et Z                                  | Étiquettes, codes-barres, journaux, TVA achats et ventes, export Excel                 |
| Statistiques      | Tableau de bord simple                                              | Ventes par article, famille, caissier, heure, caisse ; comparatifs ; marges            |
| E-commerce        | —                                                                   | Tout le domaine                                                                       |
| Maintenance       | Audit fiscal, synchronisation                                       | Import et export Excel, traçabilité générale, sauvegarde, export comptable              |

## Points du modèle à corriger d'abord

Ces choix bloquent presque tous les domaines ci-dessus. Les changer plus tard
obligerait à reprendre les écrans et les données déjà en place.

1. **Le stock appartient à l'article, pas au dépôt.** Deux établissements
   partagent aujourd'hui la même quantité.
2. **Les quantités sont entières.** Impossible de vendre 0,350 kg au poids.
3. **La catégorie est un simple texte.** Il faut des familles et sous-familles.
4. **Aucun coût n'est gardé sur l'article ni sur la ligne vendue.** Les marges
   passées ne pourraient pas être recalculées.
5. **Trois modes de paiement figés, un seul par vente.**
6. **Les montants commerciaux sont en virgule flottante**, alors que le journal
   fiscal est en millimes. Il faut une seule règle d'arrondi.

## Lots

Chaque lot est livré avec ses tests, sa migration sans perte de données, une
mise à jour en ligne et un nouvel installateur Windows.

### Lot 1 — Socle articles et stock (réalisé le 28/12/2026)

- Familles et sous-familles, unités (pièce, kg, litre), quantités décimales.
- Prix d'achat, coût moyen pondéré, marge ; coût conservé sur chaque ligne vendue.
- Dépôts, stock par dépôt, bons d'entrée, de sortie et de transfert.
- Inventaire physique avec écarts et régularisation.
- Import et export Excel des articles.

**Terminé quand** : une vente au poids sort du bon dépôt, un transfert conserve
le total, et l'inventaire ramène le stock à la quantité comptée.

À savoir :

- Mise à jour d'une base existante : `prisma db push`, puis démarrage du serveur,
  qui crée les dépôts, les familles et les coûts manquants.
- Avec plusieurs établissements, tout le stock existant arrive dans le dépôt du
  premier : répartir ensuite par des bons de transfert.
- L'import et l'export se font en CSV (lisible par Excel), pas en `.xlsx`.
- La vente au poids se saisit sur la caisse mobile ; les tables de restaurant
  restent en quantités entières, et la caisse web n'existe pas encore.

### Lot 2 — Caisse de magasin (réalisé le 28/12/2026)

- Modes de paiement paramétrables, paiement mixte, ticket restaurant.
- Retour partiel, promotions datées, touches directes, codes-barres de balance.
- Comptage par coupure, écarts, versements vers la caisse centrale.

**Terminé quand** : une vente payée en deux modes et retournée en partie donne
un Z juste et un journal fiscal vérifié.

Vérifié par `apps/backend/test/shop-register.integration.test.js`.

- **Réglages** : page « Réglages de caisse » du back-office (modes de paiement,
  promotions, touches directes, formats de balance). Les caisses les gardent
  pour travailler hors ligne.
- **Retour** : réservé au gérant ou au propriétaire. Chaque retour a son ticket
  fiscal ; la somme des retours égale toujours le ticket d'origine. Par défaut,
  l'argent est rendu dans les modes de la vente.
- **Promotion** : appliquée à la date de la vente, même synchronisée plus tard.
- **Balance** : étiquette EAN-13, préfixe 20 à 29, poids en grammes ou prix en
  millimes ; le code de l'article est celui de sa fiche.
- **Clôture du tiroir** : comptage par billet et pièce, écart, et versement
  facultatif à la caisse centrale.
- **Mise à jour d'une base existante** : `prisma db push`, sans perte de ligne.
- **Reste à essayer sur matériel** : balance, imprimante et téléphone réels.

### Lot 3 — Rapports et éditions (réalisé le 28/12/2026)

- Ventes par article, famille, caissier, caisse, heure et jour ; annulations.
- Comparatifs, marges, valeur du stock, stock à une date.
- Journaux de TVA, étiquettes de gondole et codes-barres, export Excel.

**Terminé quand** : les totaux des rapports égalent ceux des clôtures Z.

Vérifié par `apps/backend/test/reports.integration.test.js`.

- **Source** : les rapports lisent les tickets du journal fiscal, comme les Z. Le
  hors taxes est réparti sur les lignes au millime près. Une vente sans ticket
  fiscal (antérieure au journal) est signalée, pas comptée.
- **Dates** : au choix, le jour de la vente ou celui de la clôture Z. En mode
  clôture, la page compare elle-même les totaux avec les Z.
- **Marge** : coût moyen figé à la vente. Un article rendu abîmé reste à la charge
  du magasin. Le chiffre des articles sans coût connu est affiché à part.
- **Stock à une date** : calculé en remontant les mouvements, quantité et coût moyen.
- **Accès** : gérant, propriétaire et comptable ; étiquettes pour les deux premiers.
- **Base de données** : aucune modification.
- **Reste à essayer sur matériel** : étiquettes sur planche et rouleau, lecture des
  codes-barres imprimés. L'écran « Rapports » mobile garde son résumé d'origine.

### Lot 4 — Achats et fournisseurs (réalisé le 28/12/2026)

- Commande, réception, livraison, facture, retour, avoir et transformations.
- Règlements, avances, échéancier, solde fournisseur, dépenses.
- Retenue à la source et préparation du fichier TEJ.

**Terminé quand** : le solde d'un fournisseur égale ses pièces moins ses
règlements, au millime près, y compris après une annulation.

Vérifié par `apps/backend/test/purchases.integration.test.js`.

- **Pièces** : numéro continu par type (CF, BR, FF, RF, AF). Seule une commande
  peut rester en brouillon. Une pièce validée ne se modifie pas : on l'annule,
  elle garde son numéro, et le stock revient en arrière. La « livraison » est le
  numéro du bon du fournisseur, noté sur la réception.
- **Stock** : la réception et le retour le font bouger ; la facture seulement
  pour les articles sans bon de réception ; l'avoir jamais.
- **Règlements** : caisse centrale, tiroir, chèque, virement, carte ou traite.
  Ce qui n'est pas affecté à une facture est une avance.
- **Droits** : le gérant voit les pièces de son établissement ; les soldes sont
  ceux de l'entreprise. Le comptable consulte et prépare le TEJ. Seul le
  propriétaire règle la retenue.
- **Retenue** : désactivée au départ. Taux et codes du cahier des charges TEJ de
  septembre 2026, modifiables par le propriétaire.
- **TEJ** : l'application prépare le fichier XML du mois, puis un rectificatif
  si le mois change après le dépôt. Le dépôt reste manuel.
- **Mise à jour d'une base existante** : `prisma db push`, puis démarrage du
  serveur, qui reprend les anciens achats. Les achats reçus deviennent des bons
  de réception, à facturer. Leur TVA n'était pas saisie : elle se précise à la
  facture.

À confirmer avec un expert-comptable avant d'activer la retenue :

- le taux d'impôt sur les sociétés qui donne droit à la retenue de 1 % (le cahier
  des charges dit 15 %, d'autres sources 20 %) ;
- le seuil de 1 000 TND : par facture ou par paiement groupé ;
- la base hors timbre, et le traitement des avances ;
- le timbre fiscal proposé par défaut sur les factures (1 TND).

Non couvert : fournisseurs non résidents, achats en devises, retenue de 25 % sur
la TVA. Le fichier TEJ a été comparé au texte du cahier des charges, pas au
schéma XSD officiel ni à la plateforme.

### Lot 5 — Ventes sur pièces et crédit client (réalisé le 28/12/2026)

- Devis, commande, livraison, facture, avoir et transformations.
- Matricule fiscal, échéancier, acomptes, solde, traites, prix par convention.

**Terminé quand** : le solde d'un client égale ses pièces moins ses règlements,
au millime près, et la série des factures n'a ni trou ni retour en arrière.

Vérifié par `apps/backend/test/selling.integration.test.js`.

- **Pièces** : numéro continu par type (DV, CC, BL, RC, FC, AV). Seuls un devis
  ou une commande restent en brouillon. Une facture ou un avoir émis ne s'annule
  jamais et ne peut pas être daté avant le précédent : on corrige par un avoir.
  Vendeur et client sont recopiés dans la pièce au moment de l'émission.
- **Stock** : la livraison et le retour le font bouger ; la facture seulement
  pour les articles sans bon de livraison ; l'avoir si la marchandise revient.
- **Crédit** : plafond par client, contrôlé à la livraison et à la facture, sauf
  accord explicite. Les livraisons non facturées comptent dans le plafond.
- **Règlements** : mêmes modes que pour les fournisseurs. Le surplus est un
  acompte ; un chèque ou une traite impayés s'annulent et la pièce redevient due.
  La retenue gardée par le client se saisit avec le numéro de son certificat.
- **Caisse** : le mode « Crédit client » est absent au départ ; on l'ajoute dans
  « Réglages de caisse ». La caisse vérifie le plafond avec le dernier solde
  connu. Il n'est pas proposé pour l'encaissement des tables.
- **Facture d'un ticket** : elle reprend le journal fiscal, sans seconde vente ni
  seconde TVA. Un retour en caisse crée l'avoir correspondant.
- **Prix convenus** : prix fixe d'un article, ou remise sur un article, une
  famille ou tout. Ils valent pour les pièces du back-office, pas à la caisse.
- **TVA** : l'onglet « TVA » compte les factures hors tickets ; les rapports et
  les Z gardent la TVA de la caisse. Les deux s'additionnent.
- **Mise à jour d'une base existante** : `prisma db push` ajoute cinq tables et
  des champs vides à la fiche client ; rien n'est converti.

À confirmer avec un expert-comptable :

- le timbre proposé (1 TND par facture, 0 sur un avoir), modifiable à la saisie ;
  des montants différents s'appliquent aux grandes surfaces depuis 2026 ;
- les mentions de l'avoir et la numérotation par entreprise plutôt que par
  établissement ;
- la date de TVA d'une livraison facturée plus tard.

Non couvert : la facture électronique (El Fatoora / TTN). Les factures émises ici
sont des factures papier ; une entreprise soumise à la facture électronique ne
peut pas s'en contenter. Ne sont pas couverts non plus les ventes en devises et à
l'export, et l'envoi des pièces par e-mail.

### Lot 6 — Fidélité (réalisé le 28/12/2026)

- Carte, points, bons d'achat, crédit magasin, abonnements, notifications.

**Terminé quand** : un bon ne se dépense jamais deux fois, même à deux caisses,
et un retour reprend exactement les points que l'achat avait donnés.

Vérifié par `apps/backend/test/loyalty.integration.test.js`.

- **Réglages** : page « Fidélité », arrêtée au départ. Le propriétaire choisit le
  barème, la valeur du bon et les durées. L'activer ajoute le mode de paiement
  « Bon d'achat ».
- **Points** : comptés au serveur, même pour une vente hors ligne. La part payée
  avec un bon n'en donne pas. Les plus proches de leur fin partent les premiers.
  Une correction manuelle demande un motif.
- **Cartes** : numéro existant ou créé par l'application (préfixe 98), à imprimer.
  La caisse retrouve le client en scannant sa carte, même hors ligne.
- **Bons** : code à scanner (préfixe 99), utilisable en plusieurs fois, un bon par
  ticket. Le payer demande une connexion. Une vente avec bon envoyée plus de dix
  minutes après est gardée même si le bon a servi ailleurs : l'écart est inscrit
  au journal d'audit.
- **Crédit magasin** : un retour rendu en « Bon d'achat » crée un bon au code
  imprimé sur le ticket. La part payée avec un bon ne se rend jamais en argent.
- **Abonnements** : un article devient une formule (durée, passages, remise). Le
  vendre ouvre l'abonnement, le revendre le prolonge, le rendre le raccourcit. Un
  passage ne sort rien du stock. La remise est proposée par la caisse.
- **À prévenir** : liste des clients qui ont donné leur accord, avec un message
  prêt pour WhatsApp ou SMS. Rien ne part tout seul ; l'envoi automatique est
  prévu au lot 8.
- **Mise à jour d'une base existante** : `prisma db push` ajoute neuf tables, un
  mode de paiement et un champ vide à la fiche client ; rien n'est converti.

À confirmer avec un expert-comptable :

- la TVA d'une vente payée avec un bon gratuit : elle est comptée sur le prix
  entier, comme pour un paiement, et non comme une remise ;
- la TVA d'un abonnement, comptée en entier le jour de la vente ;
- la durée de validité d'un crédit magasin, et la protection des données des
  clients (accord, déclaration éventuelle).

Non couvert : la vente de cartes cadeaux, les bons et abonnements à
l'encaissement des tables, et la réservation d'un bon hors ligne.

### Lot 7 — E-commerce et logistique (réalisé le 28/12/2026)

- Commandes en ligne, préparation, expédition, chauffeurs et véhicules.

**Terminé quand** : cinq clients qui commandent en même temps les trois derniers
articles n'en obtiennent que trois, et une commande n'est encaissée qu'une fois,
avec un ticket fiscal.

Vérifié par `apps/backend/test/orders.integration.test.js`.

- **Boutique publique** : `/boutique/<adresse>`, fermée au départ. Elle ne s'ouvre
  qu'avec l'adresse et le téléphone du vendeur, des conditions de vente et une
  remise possible. Le client voit le total et les frais avant de confirmer, accepte
  les conditions, puis suit sa commande par un lien secret. Il peut l'annuler
  jusqu'à sa préparation.
- **Prix et stock** : ceux du magasin, promotions comprises. Un prix qui change
  pendant la commande oblige à revérifier. Les articles déjà commandés ne sont
  plus proposés en ligne.
- **Autres commandes** : téléphone, message ou comptoir, saisies par l'équipe.
- **Préparation** : la marchandise passe au dépôt « Commandes prêtes », que la
  caisse ne vend pas. Un manquant réduit le total.
- **Encaissement** : le ticket fiscal est émis au paiement, au retrait, au retour du
  livreur ou d'avance. Une commande payée ne s'annule qu'après un retour complet.
- **Tournées** : chauffeur, véhicule, feuille de route et bons de livraison à
  imprimer. Une commande non livrée revient dans les commandes prêtes.
- **Caisse mobile** : onglet « Commandes » pour accepter, préparer et encaisser.
  Il demande une connexion.
- **Abus** : trois commandes sans réponse par téléphone, soixante par heure et par
  boutique.
- **Mise à jour d'une base existante** : `prisma db push` ajoute neuf tables et deux
  champs aux articles ; rien n'est converti et aucun article n'est mis en ligne.

Conditions de vente proposées d'après la
[loi 2000-83](https://www.cmf.tn/sites/default/files/pdfs/reglementation/textes-reference/loi_2000-83_090800_fr.pdf),
articles 25 à 36 ; le commerçant doit les relire et les compléter.

À confirmer avec un expert-comptable :

- le moment du ticket pour une livraison payée au livreur : il est émis quand
  l'équipe enregistre le paiement ;
- la TVA des frais de livraison, réglée à 19 % au départ ;
- les mentions du bon de livraison ou de la facture qui accompagne la marchandise ;
- la protection des données des clients (loi 2004-63), qui n'a pas été étudiée.

Non couvert : le paiement en ligne, l'envoi automatique de messages (lot 8), une
application pour le livreur, les sociétés de livraison et le refus d'une partie
des articles à la porte (à traiter par un retour). Une installation Windows locale
n'est pas visible depuis Internet : la boutique demande la version en ligne.

### Lot 8 — Exploitation

Page « Exploitation » du back-office. Le propriétaire voit tout, le gérant le
journal des actions et les messages envoyés, le comptable l'export comptable.

- **Sauvegardes** (PC installé seulement) : une par jour, relue après écriture, les
  30 dernières gardées ; à la demande ; copie à télécharger sur une clé, avec un
  rappel si aucune copie n'a quitté le PC depuis sept jours. Restauration par le
  menu Démarrer : la base actuelle est d'abord sauvegardée, puis gardée sous un
  autre nom.
- **Journal des actions** : qui a fait quoi, avec les valeurs d'avant et d'après
  pour les fiches, les connexions et les connexions refusées. Les mots de passe
  et les clés n'y figurent jamais. Un essai automatique vérifie que chaque route
  qui écrit a un nom dans ce journal.
- **Messages** : suivi des commandes par SMS et e-mail, avis de fidélité par SMS aux
  clients qui ont donné leur accord, entre 9 h et 19 h. Tout est coupé au départ.
  Limite de SMS par jour ; un SMS au résultat incertain n'est pas renvoyé seul.
- **Export comptable** : écritures équilibrées, en Excel ou CSV, avec des comptes
  modifiables. Les ventes viennent du journal fiscal, par jour et par caisse.
  L'écran signale une période modifiée depuis son dernier export.
- **Mise à jour d'une base existante** : `prisma db push` ajoute cinq tables ; rien
  n'est converti.

Comptes proposés d'après le
[plan comptable tunisien publié avec Odoo](https://github.com/odoo/odoo/blob/17.0/addons/l10n_tn/data/template/account.account-tn.csv).
Les comptes 532 (banque), 461 (attente) et 709 (remises) n'y ont pas été
retrouvés ou vérifiés : à valider en premier par l'expert-comptable, avec :

- les bons de fidélité comptés en remise quand ils servent ;
- les paiements par carte passés directement en banque ;
- le résumé des tickets par jour et par caisse.

Non couvert : la sauvegarde de la version en ligne (celle de l'hébergeur), les photos
des articles dans la sauvegarde, le format propre à un logiciel comptable, le
rapprochement bancaire et les accusés de réception des SMS. Les fournisseurs de SMS
tunisiens n'ont pas été essayés : l'adresse d'envoi se règle d'après leur documentation.

### Connexions avec d'autres outils (réalisé le 29/12/2026)

Clés d'accès par outil, API `/v1`, connexion MCP pour Claude, outils prévenus d'un
changement, et questions à Claude depuis le back-office. Détails et limites :
[Connexions](connexions-api.md).

- **Mise à jour d'une base existante** : `prisma db push` ajoute cinq tables, une colonne
  facultative sur les commandes et une origine de commande ; rien n'est converti.

## À confirmer avant les lots 4 et 5

Taux et seuils de retenue à la source, droit de timbre, mentions des factures,
format TEJ et règles de numérotation doivent être vérifiés dans les textes en
vigueur et avec un expert-comptable avant d'être programmés.
