# Architecture de référence

Les contrats détaillés sont dans `docs/contracts/`. Le diagramme illustre les
frontières logiques ; chaque service applicatif sera déployable séparément.

## Vue C4 — conteneurs

```mermaid
flowchart LR
  U[Étudiant / enseignant] -->|HTTPS| W[Next.js web + BFF]
  W -->|HTTP /api/v1| G[NestJS gateway]
  G -->|HTTP interne| A[auth]
  G -->|HTTP interne| C[catalog]
  G -->|HTTP interne| CT[content]
  G -->|HTTP interne| R[requests]
  G -->|vérifie JWT via JWKS| A
  R -->|validation courte| C
  R -->|validation chapitre| CT
  A --> PA[(PostgreSQL auth)]
  C --> PC[(PostgreSQL catalogue)]
  R --> PR[(PostgreSQL requetes)]
  CT --> M[(MongoDB contenu + GridFS)]
  R -->|outbox relay| K[(Kafka)]
  CT -->|outbox relay| K
  K -->|mozart.requetes.soumises| P[processing workers]
  P -->|HTTP interne, idempotent| CT
  P -->|mozart.requetes.statuts| K
  K -->|mozart.requetes.statuts| R
  K -->|mozart.contenu.importe| C
```

Le gateway est le seul service HTTP publié. Le navigateur n'accède ni à Kafka,
ni aux bases, ni aux routes internes. Le BFF conserve le jeton dans un cookie
`HttpOnly`, `Secure` et `SameSite`; la clé privée JWT reste côté auth.

## Responsabilités et propriété des données

| Service | Écrit | Lit via contrat |
|---|---|---|
| auth | comptes, hash Argon2id, clés publiques JWKS | — |
| catalogue | fiches et index de recherche | événements d'import du contenu |
| contenu | chapitres, résultats et propriétaire de chaque résultat; fichiers binaires dans GridFS | demandes HTTP internes autorisées |
| requêtes | demande, tâches, statut, idempotency keys, outbox | événements de statut |
| traitement | aucun état métier durable | API interne contenu et messages Kafka |

Le statut d'une demande appartient à `requests`, jamais au worker ni à
`content`. Le catalogue ne lit pas MongoDB ; il construit sa propre projection
à partir des métadonnées publiées.

Chaque résultat porte le `userId` de la demande qui l'a produit. Les routes
publiques de résultat et de média vérifient ce propriétaire et répondent `404`
pour un autre compte ; le MVP ne partage pas les résultats entre utilisateurs.

## Flux d'import

1. Le BFF transmet l'identité de session et la clé d'idempotence au gateway.
2. Le gateway vérifie le JWT, supprime les en-têtes d'identité fournis par le
   client et pose des en-têtes internes de confiance.
3. Le catalogue crée d'abord un brouillon et reste propriétaire des
   métadonnées. `content` vérifie le brouillon auprès de `catalog`, valide
   UTF-8 `.txt` (10 MiB maximum), calcule SHA-256, puis écrit les chapitres et
   l'événement `contenu.importe` dans son outbox au sein d'une transaction
   MongoDB.
4. Le relay publie sur `mozart.contenu.importe`. `catalog` consomme
   l'événement et marque son brouillon comme disponible.
5. Le livre n'est disponible à la lecture qu'après cette transition ; les
   chapitres sont toujours lus via l'API propriétaire `content`.

La transaction d'outbox Mongo nécessite un replica set. Compose configure un
replica set à un seul nœud pour le développement local ; ce n'est pas une
configuration haute disponibilité. GridFS ne supporte pas les transactions
multi-documents : pour les imports binaires de la phase 2, le fichier est
d'abord stocké en staging, puis sa référence et l'événement sont enregistrés
transactionnellement. Un réconciliateur supprime les fichiers incomplets ou
orphelins après délai ; le catalogue ne voit que les imports finalisés.

## Flux de demande asynchrone

1. `requests` vérifie livre/chapitre auprès des API propriétaires `catalog` et
   `content`, valide les options, puis crée la demande, ses tâches et un ou
   plusieurs événements outbox dans une transaction PostgreSQL.
2. L'API répond `202 Accepted` avec `Location` et `request_id`; aucun appel
   synchrone au worker n'est effectué.
3. Le relay publie une tâche par événement sur
   `mozart.requetes.soumises`, avec `requestId` comme clé Kafka.
4. Un worker du groupe `traitement` consomme la tâche, marque la transition
   `in_progress`, lit le contenu via l'API interne, produit le résultat par
   `PUT` idempotent avec le propriétaire de la demande et publie la transition
   terminale.
5. `requests` valide les transitions, agrège les tâches et expose le statut.
   Une sortie en échec ne bloque pas les sorties indépendantes.

## Fiabilité, erreurs et montée en charge

- Les deux outbox préviennent la perte entre écriture durable et publication.
- Les événements sont traités au moins une fois. Les projections/status sont
  idempotents ; les résultats utilisent une clé déterministe
  `(requestId, task)` afin qu'un retry ne crée pas de doublon visible. Un
  worker sans état peut refaire le calcul après un crash.
- Producteur Kafka : `acks=all`, idempotence activée. Consommateur :
  commit manuel après traitement ou après publication confirmée en DLQ.
- Trois tentatives transitoires avec attentes 2, 4 et 8 secondes ; aucune
  reprise pour une entrée invalide ou un fichier illisible.
- La clé `requestId` répartit les demandes distinctes ; 6 partitions autorisent
  au maximum 6 workers actifs sur ce topic. Les instances supplémentaires
  restent inactives. Les messages d'une même demande gardent leur ordre.
- Les APIs et workers sont sans état local ; les médias et états durables
  résident dans leurs bases propriétaires.
- Le Compose local n'a qu'un broker Kafka, un PostgreSQL et un MongoDB : c'est
  un environnement de développement, pas une preuve de tolérance à la panne.

## Sécurité et observabilité

- Seul le gateway est publié. Les routes `/internal/...` restent dans le
  réseau Docker et exigent un secret/service identity hors du contrôle client.
- Chaque appel a un timeout explicite. Le gateway génère/préserve
  `X-Request-Id`; les événements reprennent la valeur dans `correlationId`.
- Les erreurs publiques utilisent RFC 9457. Les logs ne contiennent ni
  jetons, mots de passe, contenu intégral de livre, ni données personnelles.
- Les sondes séparent `/sante/vivant` (processus actif) et
  `/sante/pret` (dépendances utilisables).
