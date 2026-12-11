# Contrat Kafka — événements v1

## Enveloppe commune

Chaque message est un objet JSON UTF-8 conforme à
[`event.schema.json`](event.schema.json) :

```json
{
  "id": "6f1c2b9e-4a8d-4f61-9a55-2f4f1d3c8e10",
  "type": "requete.soumise",
  "version": 1,
  "source": "requetes",
  "time": "2026-12-10T10:15:30.000Z",
  "correlationId": "c1d6a6e2-0b0e-4c4b-8a3e-7d8f0f5a2b11",
  "data": {}
}
```

`id` est l'identifiant unique de l'événement et la clé d'idempotence.
`correlationId` reprend le `X-Request-Id` initial. `version` est la version du
schéma du message ; un changement incompatible exige un nouveau contrat et un
plan de migration.

## Topics et routage

| Topic | Partitions locales | Clé Kafka | Producteur → consommateur |
|---|---:|---|---|
| `mozart.contenu.importe` | 3 | `bookId` | content outbox → catalog |
| `mozart.requetes.soumises` | 6 | `requestId` | requests outbox → groupe `traitement` |
| `mozart.requetes.statuts` | 3 | `requestId` | traitement → groupe `requetes` |

Chaque topic possède un topic de lettre morte `<topic>.dlq` créé avec le même
nombre de partitions. Une seule instance ne lit chaque partition au sein d'un
même groupe ; le topic de soumission limite donc à six le nombre de workers
actifs en parallèle au départ.

Une demande comportant plusieurs sorties publie un événement
`requete.soumise` par tâche. Ces événements partagent le même `requestId` et
sont donc ordonnés sur la même partition.

## Types et payloads

| `type` | `source` | Champs obligatoires dans `data` |
|---|---|---|
| `contenu.importe` | `contenu` | `bookId`, `contentVersion`, `chapterCount` |
| `requete.soumise` | `requetes` | `requestId`, `userId`, `bookId`, `task`, `options` |
| `requete.statut_change` | `traitement` | `requestId`, `task`, `status`; `resultId` si terminé; `errorCode` si échoué |

`task` vaut `summary`, `audio`, `translation`, `reading_sheet`, `flashcards`
ou `concepts`. `status` vaut `in_progress`, `completed` ou `failed`.
N'inclure ni contenu de livre, ni jeton, ni mot de passe dans Kafka. Les
résultats sont référencés par identifiants et chargés par l'API `content`.
Le `userId` de `requete.soumise` identifie le propriétaire de la demande et
du résultat ; il ne rend pas les résultats accessibles aux autres comptes.

## Publication et consommation

- `requests` écrit `requests` et `outbox_events` dans la même transaction
  PostgreSQL. Le relay publie les lignes non envoyées puis marque leur envoi ;
  une publication répétée est possible et attendue.
- Pour le MVP texte, `catalog` crée le brouillon et reste propriétaire des
  métadonnées. `content` valide le brouillon via son API, puis écrit les
  chapitres et outbox dans une transaction MongoDB ; le catalogue consomme
  l'événement et marque son brouillon disponible.
- GridFS ne supporte pas les transactions multi-documents. Pour les fichiers
  binaires futurs, le service stocke d'abord dans une zone de staging, puis
  valide métadonnées et outbox dans une transaction séparée. Un réconciliateur
  nettoie les uploads orphelins/incomplets ; seul un contenu finalisé est
  publié dans Kafka.
- Producteurs : `acks=all`, idempotence activée, clé Kafka définie ci-dessus.
- Consommateurs : commits automatiques désactivés ; traiter un événement avant
  de valider l'offset. Les effets sont idempotents : projection catalogue par
  `bookId`, état des demandes par tâche, résultat par `(requestId, task)`.
  Le worker stateless peut recalculer après un crash, mais ne crée pas un
  résultat visible en double.
- Erreurs transitoires seulement : trois tentatives avec délais 2, 4 et 8 s.
  Une erreur définitive va directement en DLQ.
- Après épuisement des reprises, publier la lettre morte et le statut d'échec,
  puis valider l'offset. Ne jamais valider l'offset si l'écriture DLQ a échoué.
- La DLQ conserve l'enveloppe d'origine et ajoute `failedAt`, `consumer`,
  `attempts`, `errorCode` et un message d'erreur expurgé de toute donnée privée.
