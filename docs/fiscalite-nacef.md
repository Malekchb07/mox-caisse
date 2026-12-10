# Conformité fiscale — caisse enregistreuse (Tunisie, système NACEF)

**Date** : 2026-12-10
**Textes** : décret gouvernemental n° 2019-1126 du 26 novembre 2019 (article 48 de la loi de finances 2016) ; arrêté du ministre des Finances du 14 octobre 2025 (catégories et calendrier).

## Calendrier connu

| Échéance | Entreprises concernées (selon la presse, à confirmer au JORT et auprès de la DGI) |
| --- | --- |
| 1er novembre 2025 | Première phase : services de consommation sur place |
| 1er juillet 2026 | Toutes les personnes morales servant des aliments ou boissons consommés sur place (cafés, restaurants, salons de thé, fast-food…) |
| 1er juillet 2027 | Annoncé pour les personnes physiques au régime réel |

Une extension à tous les commerces (boutiques, épiceries, pharmacies…) est évoquée mais n’est pas confirmée par un texte publié à ce jour. L’architecture ci-dessous est donc commune à tous les types de commerce.

## Exigences du décret et réponse de la caisse

| Article | Exigence | Mise en œuvre |
| --- | --- | --- |
| 2 | Module de caisse + module de données fiscales + plateforme du ministère | Module de caisse : `sales`, `hospitality`. Module fiscal : `apps/backend/src/modules/fiscal`. Transmission : `FiscalTransmissionService` (passerelle à brancher, voir plus bas). |
| 3, 8, 11 | Caisse homologuée, fournisseur accrédité, certificat électronique par caisse | **À faire par le fournisseur** : dossier sur homologation.nacef.tn. Le logiciel est prêt à recevoir l’identifiant du module fiscal et de la caisse (`Branch.fiscalModuleId`, `Branch.cashRegisterId`). |
| 4 | Pas de modification ni d’effacement des opérations ; traces ; alarmes | Journal `FiscalRecord` en ajout seul, chaîné par SHA-256, protégé par des déclencheurs PostgreSQL (`fiscal.immutability.ts`). Les ventes journalisées ne peuvent plus être modifiées ni supprimées. Traces et alarmes : `FiscalAuditEvent` (copies, clôtures, vérifications, changements d’identité ou de module, ventes hors ligne tardives, échecs de transmission). |
| 4 | Données pré-programmées non modifiables pendant la transaction | Le serveur fige nom, prix TTC et taux de TVA de chaque ligne au moment de la vente ; un écart de catalogue sur une vente hors ligne exige la validation tracée d’un responsable. |
| 5 | Types d’opérations : achat, remboursement, formation | `FiscalOperationType` : `sale`, `refund`, `training`. Mode formation : `POST /fiscal/training-tickets`, activable dans les réglages mobiles ; ticket numéroté et chaîné, marqué « SANS VALEUR FISCALE », sans vente, paiement ni stock, compté à part dans les rapports X et Z. |
| 6 | Rapport quotidien de clôture et rapport financier des recettes | Rapport Z (`POST /fiscal/closures`), une fois par jour, chaîné et non modifiable ; rapport X de consultation (`GET /fiscal/reports/x`). Ventilation par taux de TVA et par moyen de paiement, et grand total perpétuel. |
| 7 | Mentions du ticket | Numéro de ticket, identifiant du module fiscal, date, raison sociale, nom commercial, matricule fiscal, type d’opération, type de ticket (original, copie avec un nouveau numéro, pro-forma), lignes avec quantité et prix HT, total, montant et taux de TVA, mode de paiement, montant payé et rendu, QR code. |
| 12 | Identifiant par agent | Chaque opération porte l’utilisateur authentifié (`userId`, imprimé comme « Agent »). |
| 13 | Communication permanente ; pannes signalées ; réparation sous 3 jours | File de transmission par établissement, dans l’ordre strict de la chaîne ; reprise automatique avec attente croissante (30 s à 1 h). Chaque panne est enregistrée (`FiscalTransmissionOutage`) : trace au début, alerte à 24 h, alarme à 72 h (délai de réparation), alarme au-delà de 10 jours de panne dans l’année. Le back-office (Conformité fiscale) affiche l’état de la liaison, les jours de panne et les refus. |
| 15 | Interdiction de falsifier | Vérification d’intégrité (`POST /fiscal/verify`) : recalcul des empreintes, contrôle des trous de numérotation, des liens de chaîne et du compteur. Toute anomalie déclenche une alarme. |

## Fonctionnement

- **Numérotation** : un compteur par établissement (`FiscalSequence`), verrouillé dans la transaction de vente. Les numéros se suivent donc sans trou, même avec plusieurs caisses connectées en même temps.
- **Montants** : le journal stocke les montants en millimes entiers. La remise globale est répartie au prorata des lignes, puis la TVA est calculée par taux (HT = TTC × 100 / (100 + taux)).
- **Hors ligne** : une vente enregistrée sans réseau donne un *ticket provisoire non fiscal*. Le ticket fiscal numéroté est émis à la synchronisation, avec la date d’opération d’origine. Les dates dans le futur (plus de 5 minutes) et les ventes de plus de 30 jours sont refusées.
- **Réimpression** : `POST /fiscal/records/:id/copies` émet un ticket « COPIE » avec un nouveau numéro et l’enregistre dans le journal d’audit.
- **Impression** :
  - navigateur : `/tickets/:id`, en 80 mm ou 58 mm, avec n’importe quelle imprimante thermique installée sous Windows ;
  - imprimante réseau ESC/POS sur le port 9100 : `POST /fiscal/records/:id/print` ;
  - flux binaire ESC/POS avec QR code natif : `GET /fiscal/records/:id/escpos`, envoyé par l’application mobile aux imprimantes Bluetooth BLE.

## Configuration

| Variable | Rôle |
| --- | --- |
| `JWT_SECRET` | Obligatoire en production, 32 caractères minimum. |
| `CORS_ORIGINS` | Liste des origines autorisées, séparées par des virgules (facultatif). |
| `FISCAL_GATEWAY_URL` | URL de la passerelle du module de données fiscales homologué. Elle reçoit `POST /records` et `POST /closures`. |
| `FISCAL_GATEWAY_TOKEN` | Jeton porteur transmis à la passerelle (facultatif). |
| `FISCAL_TRANSMISSION_INTERVAL_MS` | Intervalle entre deux tentatives de transmission (30 000 ms par défaut, 0 pour désactiver). |

## Rapports X, Z et tiroir-caisse

- **Journal** : un seul journal numéroté par établissement (une caisse = un établissement aujourd'hui, `cashRegisterId`).
- **Rapports X et Z** : totaux, TVA par taux, ventilation par mode de paiement (ventes, remboursements, net) et par utilisateur (ventes, remboursements, net par mode de paiement, copies, tickets de formation). La somme des utilisateurs est égale au net du rapport. Le remboursement est attribué à l'utilisateur qui l'a fait. La ventilation est figée et chaînée dans la clôture Z.
- **Session de caisse** (tiroir) : fond initial, encaissements par mode de paiement, entrées et sorties, remboursements en espèces. Espèces attendues = fond + espèces encaissées − remboursements en espèces de la session + entrées − sorties. Un remboursement en espèces est toujours déduit de la session ouverte au moment du remboursement.

## Transmission : fonctionnement

Le protocole officiel n’est pas public (cahier des charges réservé aux fournisseurs accrédités). Tout ce qui ne dépend pas du protocole est en place dans `fiscal-transmission.service.ts` :

- **Ordre** : par établissement, tickets dans l’ordre de numérotation, puis clôtures Z, une clôture ne partant qu’après tous ses tickets. Au premier échec, l’établissement s’arrête pour ne jamais créer de trou côté plateforme.
- **Panne ou refus** : une erreur réseau ou 5xx est une panne (nouvel essai automatique). Une réponse 400, 401, 403, 404, 413 ou 422 est un refus : le document passe en `rejected`, une alarme est créée et la file de l’établissement est bloquée. Après correction, le propriétaire la remet en file (`POST /fiscal/transmissions/requeue`) ; les données fiscales ne sont jamais modifiées.
- **Doublons** : chaque envoi porte l’en-tête `Idempotency-Key` (empreinte du document). Si la réponse se perd, le renvoi n’est pas compté deux fois.
- **Plusieurs serveurs** : un bail par établissement (`FiscalTransmissionState`) garantit qu’une seule instance transmet à la fois.
- **Contenu** : chaque ticket part avec son `payload` signé, `previousHash` et `hash`, de sorte que la plateforme peut recalculer l’empreinte et vérifier la chaîne.

Routes : `GET /fiscal/transmissions` (état), `POST /fiscal/transmissions/process` (gérant, son établissement seulement), `POST /fiscal/transmissions/requeue` (propriétaire).

**Simulateur de développement** : `node apps/backend/scripts/fiscal-platform-simulator.js 4010`, puis `FISCAL_GATEWAY_URL=http://localhost:4010`. Il vérifie empreintes, continuité et doublons, et simule une panne ou un refus (`POST /_control {"mode":"down"|"reject"|"up"}`). Ce n’est pas le protocole NACEF. Test de bout en bout : `apps/backend/test/fiscal-transmission.test.js`.

En exploitation, le compte PostgreSQL de l’application ne doit pas avoir le droit de supprimer ou de remplacer les déclencheurs. Seule une base de test peut utiliser `SET LOCAL caisse.fiscal_purge = 'on'`.

## Reste à faire pour l’homologation

1. Accréditation du fournisseur et téléchargement du cahier des charges technique sur homologation.nacef.tn (Centre d’information fiscale : 81 100 400).
2. Implémenter le protocole officiel dans un adaptateur `FiscalGateway` : format des messages, signature et chiffrement par certificat électronique (décret 2008-2639), et format officiel du QR code. Le QR actuel (`CAISSE-TN|v1|…`) est provisoire.
3. Passer les tests d’intégration avec la plateforme centrale, puis faire enregistrer chaque caisse (article 12 : activité, adresse, bureau de contrôle, taux de TVA, estimations mensuelles).
4. Faire valider par un expert-comptable les taux de TVA par activité. Par défaut, un produit est à 19 % ; le taux se règle dans la fiche produit.
5. Déclarer les pannes au ministère selon la procédure du cahier des charges. Les pannes sont déjà détectées, datées et alertées (24 h, 72 h, 10 jours par an) ; il reste à brancher la déclaration officielle.
6. Hors du périmètre de la caisse : facturation électronique TEIF (TTN/El Fatoora), imposée par l’article 53 de la loi de finances 2026 pour certaines prestations de services. C’est un régime distinct.
