# Contrat HTTP — API v1

Toutes les routes publiques passent par le gateway sous `/api/v1`. Le gateway
est le seul point d'entrée ; les routes `/internal/...` sont privées au réseau
Docker.

## Conventions communes

- JSON UTF-8 ; identifiants UUID v4 ; dates ISO 8601 UTC.
- `X-Request-Id` est renvoyé sur chaque réponse et repris dans les logs.
- Les erreurs utilisent `application/problem+json` (RFC 9457) avec `type`,
  `title`, `status`, `detail`, `instance` et l'identifiant de requête.
- Une demande asynchrone répond `202 Accepted` et inclut `Location`.
- `Idempotency-Key` est obligatoire pour créer une demande et recommandé pour
  tout import. Pour une demande, même clé, même propriétaire et même contenu
  renvoient la ressource existante ; une réutilisation avec un contenu
  différent renvoie `409`.
- Un accès à la ressource d'un autre utilisateur renvoie `404`, pas `403`.
- Les entrées sont validées à la frontière HTTP ; les timeouts interservices
  sont explicites (3 s par défaut, 10 s pour l'import).
- Chaque API et worker expose `GET /sante/vivant` et `GET /sante/pret` sur le
  réseau interne. La première sonde vérifie le processus ; la seconde vérifie
  les dépendances nécessaires au travail.

## Routes publiques

| Méthode et route | Service | Accès | Réponse et erreurs principales |
|---|---|---|---|
| `POST /api/v1/auth/inscription` | auth | public | `201`; `400`, `409` |
| `POST /api/v1/auth/connexion` | auth | public | `200` et cookie sécurisé; `400`, `401` |
| `GET /api/v1/auth/moi` | auth | connecté | `200`; `401` |
| `GET /api/v1/livres?q=&langue=&page=&taille=` | catalog | public | `200` paginé; `400` |
| `GET /api/v1/livres/{bookId}` | catalog | public | `200` pour une œuvre publique; `404` |
| `GET /api/v1/sources/oeuvres?q=&sourceId=&page=&taille=` | catalog | public | `200` paginé, uniquement sources configurées; `400` |
| `POST /api/v1/sources/{sourceId}/oeuvres/{sourceWorkId}/imports` | content | connecté | `202` + `Location`; ingestion asynchrone; `400`, `401`, `404`, `409`, `422`, `503` |
| `POST /api/v1/bibliotheque/imports` | content | connecté | `202` + `Location`; UTF-8 `.txt`, max 10 MiB; `400`, `401`, `413`, `415` |
| `GET /api/v1/imports/{importId}` | content | propriétaire de l'import | `200` avec état; `404` |
| `GET /api/v1/bibliotheque` | content | connecté | `200`, livres privés du propriétaire uniquement |
| `GET /api/v1/bibliotheque/{bookId}` | content | propriétaire | `200`; `404` si le livre privé n'existe pas ou appartient à un autre compte |
| `GET /api/v1/livres/{bookId}/chapitres` | content | public ou propriétaire | `200`; `404` |
| `GET /api/v1/livres/{bookId}/chapitres/{chapterNumber}` | content | public ou propriétaire | `200`; `404` |
| `POST /api/v1/requetes` | requests | connecté | `202` + `Location`; `400`, `401`, `409` |
| `GET /api/v1/requetes` | requests | connecté | `200`, demandes du propriétaire uniquement |
| `GET /api/v1/requetes/{requestId}` | requests | connecté | `200`; `404` |
| `GET /api/v1/resultats/{resultId}` | content | propriétaire de la demande | `200`; `404` si le résultat n’existe pas ou appartient à un autre compte |
| `GET /api/v1/medias/{mediaId}` | content | propriétaire de la demande | `200`/`206`; `404` si le média n’existe pas ou appartient à un autre compte, `416` |

Chaque demande cible un chapitre précis (`chapterNumber` obligatoire, entier
supérieur ou égal à 1). Elle accepte un ou plusieurs types :
`summary`, `audio`, `translation`, `reading_sheet`, `flashcards` et
`concepts`. Les options dépendent du type ; `targetLanguage` est obligatoire
pour une traduction. Le MVP doit au minimum compléter le résumé ; les autres
types sont activés au jalon correspondant.

Le catalogue public ne contient que les œuvres validées depuis une source
configurée du domaine public ou sous licence ouverte ; chaque fiche expose la
source et la licence. Les fichiers envoyés via `/bibliotheque/imports` restent
privés à leur propriétaire et ne sont jamais projetés au catalogue. Une
ingestion externe ne prend qu'un `sourceId` et un `sourceWorkId`, jamais une
URL libre. L'accès à un livre privé d'un autre compte renvoie `404`.

## Routes privées entre services

Les routes internes ne sont pas publiées par le gateway. Elles exigent une
identité de service et ont un délai d'expiration.

| Méthode et route | Propriétaire | Invariant |
|---|---|---|
| `POST /internal/imports/{importId}/start` | content | Réservé au worker ; transition idempotente `pending -> processing`, sans reculer un état terminal |
| `GET /internal/imports/{importId}/content` | content | Réservé au worker ; retourne un contenu privé en attente et son `userId`, sans transporter le texte dans Kafka |
| `POST /internal/imports/{importId}/complete` | content | Réservé au worker ; finalise idempotemment l'import dans une transaction Mongo ; pour une source, reçoit `{title, chapters}` ; pour un fichier privé, le contenu est découpé par `content` |
| `POST /internal/imports/{importId}/fail` | content | Réservé au worker ; enregistre un code d'échec terminal et supprime le staging privé dans la même transaction |
| `GET /internal/books/{bookId}/chapters/{chapterNumber}` | content | Lit un chapitre prêt sans accès direct à MongoDB ; vérifie le `userId` de confiance fourni par le service appelant pour les livres privés |
| `GET /internal/sources/{sourceId}/works/{sourceWorkId}/eligibility` | catalog | Retourne séparément l'admissibilité de publication, de traitement et de partage du résultat transformé, d'après la source, la provenance et la licence |
| `POST /internal/results/cache/resolve` | content | Reçoit `requestId`, `userId`, `bookId`, `chapterNumber`, tâche, options déjà normalisées et `processorVersion` ; résout provenance/version et vérifie avec Catalogue le droit de partage ; enregistre le contexte idempotent pour la tâche ; `200 {cacheHit: true, resultId}` sur hit en créant/résolvant la référence propre à la demande, sinon `200 {cacheHit: false}` |
| `PUT /internal/results/{requestId}/{task}` | content | Après miss, enregistre le résultat privé lié au contexte de résolution (conflit de propriétaire refusé) et alimente le référentiel partagé uniquement si l'admissibilité est confirmée ; upsert idempotent, une référence par demande et type |
| `GET /internal/results/{requestId}/{task}` | content | Retourne uniquement le résultat appartenant à la tâche |
| `GET /.well-known/jwks.json` | auth | Expose les clés publiques, jamais la clé privée |

Les routes `content` internes acceptent uniquement un appel de service
authentifié ; les routes sous `/api/v1` ne font confiance à `x-user-id` qu'après
validation de l'identité du gateway. L'import depuis une source vérifie
`sourceId` dans la liste configurée, puis consulte `catalog` avec un timeout
explicite. La réponse d'admissibilité contient `publishable`, `processable`,
`shareable`, `licenseId` et, si nécessaire, `attribution`. La publication est
refusée si la source, la provenance ou la licence ne sont pas validées.

Les imports privés sont stockés avec leur propriétaire dans `content` et
l'événement v2 ne contient que `importId`, `bookId`, `userId` et `contentRef`.
Opération, staging et outbox sont écrits dans une seule transaction MongoDB.
Le statut d'import suit `pending -> processing -> completed | failed`.
Le relay peut republier une ligne si le processus tombe après l'accusé Kafka ;
le consommateur doit donc rester idempotent. Aucun import privé ne produit
`contenu.importe`.

## Statuts de demande

- Tâche : `pending -> in_progress -> completed | failed`.
- Demande : `pending -> in_progress -> completed | partial | failed`.
- Les états terminaux ne reculent jamais. `partial` signifie qu'au moins une
  tâche a réussi et qu'au moins une autre a échoué.
- Une répétition d'un même événement ou une transition tardive ne remet pas
  une tâche à `pending`/`in_progress`.
- Le suivi et l'historique des routes publiques vérifient le propriétaire ;
  un autre compte reçoit `404`. Pour un résultat partagé admissible, l'accès
  s'effectue à travers la référence de la demande courante, jamais par la
  demande ou le suivi d'un autre compte.
- Les fichiers personnels et leurs résultats sont privés ; aucun identifiant
  du référentiel partagé n'est exposé.

## Exemple : création d'une demande

```http
POST /api/v1/requetes
Idempotency-Key: 6acb9478-3fce-4bc8-9e2d-3b340a1fa701
Content-Type: application/json
```

```json
{
  "bookId": "c1b57661-9817-49b6-9ec7-d5b73f339f28",
  "chapterNumber": 3,
  "outputs": ["summary"],
  "options": { "language": "fr", "summaryLength": "medium" }
}
```

```http
HTTP/1.1 202 Accepted
Location: /api/v1/requetes/74cb4ac6-dcb4-4a2d-b715-2c0f56f7e801
X-Request-Id: 7ed58aaa-0267-47a5-b623-7e8388a60b31
```

```json
{
  "requestId": "74cb4ac6-dcb4-4a2d-b715-2c0f56f7e801",
  "status": "pending",
  "outputs": [{ "type": "summary", "status": "pending" }]
}
```
