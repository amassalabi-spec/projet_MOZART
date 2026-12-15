# Architecture de référence

Les contrats détaillés sont dans `docs/contracts/`. Le diagramme illustre les
frontières logiques ; chaque service applicatif sera déployable séparément.

## Vue C4 — conteneurs

```mermaid
flowchart LR
  U[Utilisateur] -->|HTTPS| W[Next.js web + BFF]
  W -->|HTTP /api/v1| G[NestJS gateway]
  G -->|HTTP interne| A[auth]
  G -->|HTTP interne| C[catalog]
  G -->|HTTP interne| CT[content]
  G -->|HTTP interne| R[requests]
  C -->|sources configurées| S[Sources autorisées]
  G -->|vérifie JWT via JWKS| A
  R -->|validation courte| C
  R -->|validation chapitre| CT
  A --> PA[(PostgreSQL auth)]
  C --> PC[(PostgreSQL catalogue)]
  R --> PR[(PostgreSQL requetes)]
  CT --> M[(MongoDB contenu + GridFS)]
  R -->|outbox relay| K[(Kafka)]
  CT -->|outbox relay| K
  K -->|mozart.contenu.imports-demandes| P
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
| catalogue | fiches publiques, provenance/licence et index de recherche | événements d'import public du contenu |
| contenu | imports et chapitres privés/publics, résultats partagés admissibles, références par demande et propriétaires; fichiers binaires dans GridFS | demandes HTTP internes autorisées |
| requêtes | demande, tâches, statut, idempotency keys, outbox | événements de statut |
| traitement | aucun état métier durable | API interne contenu et messages Kafka |

Le statut d'une demande appartient à `requests`, jamais au worker ni à
`content`. Le catalogue ne lit pas MongoDB ; il construit sa propre projection
à partir des métadonnées publiées.

Chaque livre importé par un utilisateur porte son `userId` et n'est jamais
inclus dans la projection publique du catalogue. Les œuvres publiques sont
uniquement celles issues d'une source configurée dont la licence est validée.
Chaque suivi et historique porte le `userId` de la demande et reste privé.
Un résultat de transformation admissible peut être conservé dans un
référentiel partagé pour éviter un second calcul, mais l'accès se fait via la
demande de l'utilisateur courant ; aucune demande ou métadonnée d'un autre
compte n'est révélée. Les transformations de fichiers importés par un
utilisateur restent privées.

## Flux d'import depuis une source autorisée

1. L'utilisateur choisit une œuvre exposée par un connecteur source configuré ;
   aucune URL arbitraire n'est acceptée.
2. `content` valide l'identifiant de source et sa licence via le catalogue,
   crée une opération durable et son événement d'outbox dans MongoDB, puis
   répond `202` avec l'identifiant de suivi.
3. Le relay publie `contenu.import_source_demande` avec les références
   (`importId`, `bookId`, `sourceId`, `sourceWorkId`) sur
   `mozart.contenu.imports-demandes`. Le worker récupère
   l'œuvre auprès du connecteur autorisé ; Kafka ne transporte jamais son texte.
4. `content` stocke les chapitres et la provenance, puis écrit l'événement
   `contenu.importe` dans son outbox. Le catalogue consomme cet événement et
   projette l'œuvre publique avec source, licence et attribution.
5. Seul un import validé apparaît au catalogue. Paywall, DRM et authentification
   tierce ne sont jamais contournés.

## Flux d'import privé

1. Le BFF transmet l'identité de session et le fichier au gateway ; celui-ci
   authentifie l'utilisateur et transmet l'identifiant vérifié.
2. `content` valide le fichier `.txt` UTF-8 (10 MiB maximum), le stocke en
   staging dans sa base propriétaire, puis écrit l'opération et
   `contenu.import_prive_demande` (avec une référence interne, jamais le
   contenu) dans son outbox MongoDB.
3. Le worker traite le fichier, et `content` associe les chapitres au `userId`.
   Ils sont accessibles uniquement au propriétaire. Aucun événement
   `contenu.importe` de projection publique n'est émis ; le catalogue ne reçoit
   ni métadonnées ni contenu de cet import.
4. Les demandes de résumé/audio peuvent utiliser ces chapitres par l'API
   interne, après vérification de l'accès et de l'identité de service.

Les transactions d'outbox Mongo nécessitent un replica set. Compose configure un
replica set à un seul nœud pour le développement local ; ce n'est pas une
configuration haute disponibilité. GridFS ne supporte pas les transactions
multi-documents : pour les imports binaires de la phase 2, le fichier est
d'abord stocké en staging, puis sa référence et l'événement sont enregistrés
transactionnellement. Un réconciliateur supprime les fichiers incomplets ou
orphelins après délai ; le catalogue ne voit que les imports publics finalisés.

## Flux de demande asynchrone

1. `requests` vérifie livre/chapitre auprès des API propriétaires `catalog` et
   `content`, valide les options, puis crée la demande, ses tâches et un ou
   plusieurs événements outbox dans une transaction PostgreSQL.
2. L'API répond `202 Accepted` avec `Location` et `request_id`; aucun appel
   synchrone au worker n'est effectué.
3. Le relay publie une tâche par événement sur
   `mozart.requetes.soumises`, avec `requestId` comme clé Kafka.
4. Un worker du groupe `traitement` consomme la tâche et marque la transition
   `in_progress`. Il demande d'abord à `content` de résoudre le résultat partagé
   à partir de la provenance de l'œuvre, du chapitre, des options et de la
   version du traitement. En cas de hit, `content` crée une référence de
   résultat pour la demande courante. En cas de miss, le worker lit le contenu
   via l'API interne, produit le résultat et l'enregistre par `PUT` idempotent.
   Il publie ensuite la transition terminale propre à la demande.
5. `requests` valide les transitions, agrège les tâches et expose le statut.
   Une sortie en échec ne bloque pas les sorties indépendantes.

## Référentiel partagé des résultats transformés

- `content` possède les artefacts de transformation partagés et les références
  propres à chaque demande. « Public » signifie ici réutilisable par les
  utilisateurs MOZART à travers leur propre demande ; le référentiel n'est pas
  listé au catalogue et n'a pas d'endpoint de lecture anonyme/publique.
- Une entrée n'est admissible que si `catalog` confirme que la provenance et
  la licence autorisent la conservation et le partage du résultat transformé.
  Une licence qui autorise la lecture ou le traitement, mais pas le partage du
  résultat, ne suffit pas. Les livres importés comme fichiers personnels et
  leurs résultats sont toujours exclus, même si leur empreinte correspond.
- La clé canonique comprend `(sourceId, sourceWorkId, contentVersion,
  chapterNumber, task, options normalisées, processorVersion)`. Elle s'appuie
  sur l'identité de la source autorisée, pas sur l'identifiant d'une copie
  privée propre à un utilisateur. `processorVersion` change avec le
  modèle, le prompt ou les paramètres de génération ; une nouvelle version
  entraîne un cache miss.
- Sur un hit, `content` crée/résout un résultat lié au `requestId` et au
  `userId` courant, pointant vers l'artefact partagé. Chaque demande conserve
  son statut, son historique et ses droits propres ; les autres demandes ne
  sont pas visibles.
- Sur un miss admissible, le résultat généré alimente le référentiel partagé
  et reçoit une référence pour la demande courante. Une demande non admissible
  produit uniquement un résultat privé.
- Les fichiers audio suivent le cycle de vie staging/validation GridFS déjà
  défini ; la référence partagée n'est publiée qu'après validation du média.
- Toute modification de version du contenu, retrait de licence ou changement
  d'admissibilité invalide l'entrée correspondante. Le référentiel est
  supprimable et ne contient ni statut de demande ni historique utilisateur.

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
