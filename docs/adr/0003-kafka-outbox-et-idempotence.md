# ADR-003 — Kafka, outbox et idempotence

- **Statut :** acceptée
- **Décision :** 10 décembre 2026

## Contexte

Une demande doit être acceptée même si le traitement est lent ou indisponible.
Écrire dans une base puis publier séparément dans Kafka peut perdre
l'événement si le processus tombe entre ces deux opérations.

## Décision

Les demandes et leur outbox sont enregistrées atomiquement dans PostgreSQL.
Pour l'import texte MVP, les chapitres, métadonnées et événement outbox sont
enregistrés atomiquement dans MongoDB. Les relays publient vers Kafka. Les
consommateurs sont au moins une fois, idempotents, et valident l'offset après
le traitement ou après une publication DLQ confirmée.

## Conséquences

- MongoDB local doit être un replica set même s'il n'a qu'un seul nœud.
- GridFS ne supporte pas les transactions multi-documents : les fichiers
  binaires futurs sont mis en staging avant la transaction métadonnées/outbox,
  puis les fichiers orphelins sont nettoyés par réconciliation.
- Les clés Kafka sont `bookId` pour les imports et `requestId` pour les
  demandes/statuts ; les blobs ne sont jamais dans les messages.
- Un résultat est adressé de façon déterministe par demande et type de sortie.
- Les pannes de broker peuvent retarder une publication, mais l'outbox la
  conserve pour reprise.
- « Exactly once » n'est pas revendiqué ; l'état final observable ne comporte
  pas de doublons.

## Options écartées

- Publication Kafka directe après chaque écriture : fenêtre de perte entre la
  validation DB et le publish.
- Appel HTTP synchrone vers le worker : dépendance temporelle, pas d'absorption
  des pics et risque de timeout client.
