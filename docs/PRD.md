# PRD — MOZART Lecture

## Objectif et périmètre

MOZART Lecture permet à un utilisateur de trouver une œuvre depuis des sources autorisées, d’importer un fichier qu’il a le droit d’utiliser, de lire un chapitre et de demander un résumé ou une version audio. Les fichiers fournis par un utilisateur restent privés à son compte ; seuls les livres issus de sources du domaine public ou sous licence ouverte sont proposés au catalogue commun. Les usages et critères de réussite sont définis dans la [vision du projet](vision.md).

La première version est une application web responsive. Elle couvre le catalogue public, les comptes utilisateurs, l’import de livres publics autorisés ou de fichiers privés, la lecture par chapitre, la production de résumés et d’audios, le suivi des demandes et leur historique. L’application mobile native, les recommandations personnalisées et les annotations sont reportées.

## Exigences fonctionnelles

Les exigences indispensables définissent le parcours de livraison initial. L’historique fait partie du périmètre et peut être réalisé après le suivi individuel d’une demande.

| ID | Priorité | Fonctionnalité | Critères d’acceptation |
| --- | --- | --- | --- |
| EF-01 | Indispensable | Inscription et connexion | Un visiteur crée un compte et se connecte. Une inscription avec une adresse déjà utilisée renvoie `409`. |
| EF-02 | Indispensable | Catalogue et recherche | Un visiteur recherche une œuvre dans le catalogue public paginé. Les fiches indiquent la source et la licence ; seuls les livres publiés et autorisés sont visibles. |
| EF-03 | Indispensable | Lecture d’un chapitre | Un utilisateur connecté sélectionne un chapitre public ou privé qui lui appartient. Un chapitre inconnu ou un livre privé d’un autre utilisateur renvoie `404`. |
| EF-04 | Indispensable | Importer un fichier personnel | Un utilisateur connecté importe un fichier texte UTF-8 qu’il a le droit d’utiliser, de 10 MiB maximum. Le livre est conservé dans sa bibliothèque privée, n’apparaît pas au catalogue public et est inaccessible aux autres comptes (`404`). Un fichier trop grand renvoie `413`. |
| EF-05 | Indispensable | Demande et suivi | Un utilisateur demande un résumé ou un audio pour un chapitre auquel il a accès. La soumission renvoie `202` et une adresse de suivi. Deux soumissions identiques avec la même clé d’idempotence pour le même compte renvoient le même identifiant sans doublon. Le suivi est privé ; un autre compte reçoit `404`. |
| EF-06 | Indispensable | Consultation du résultat | Le demandeur peut lire le résumé ou écouter l’audio une fois le traitement terminé. Son suivi et son historique restent privés (`404` pour un autre compte). Pour une œuvre de source autorisée dont la licence permet le partage du résultat transformé, la sortie peut être réutilisée par d’autres utilisateurs qui demandent le même traitement ; le livre importé par un utilisateur et ses transformations restent privés. Une plage valide sur le flux WAV renvoie `206`. |
| EF-07 | Souhaitable | Historique personnel | L’utilisateur retrouve ses demandes. Un accès direct à la demande privée d’un autre utilisateur renvoie `404`. |
| EF-08 | Indispensable | Importer depuis une source autorisée | Un utilisateur choisit une œuvre trouvée via une source configurée du domaine public ou sous licence ouverte et demande son import. Le contenu n’est publié au catalogue qu’après validation de la source, de la licence et de l’import ; l’opération longue est suivie de façon asynchrone. |

## Exigences non fonctionnelles

| Domaine | Exigence | Vérification |
| --- | --- | --- |
| Performance | Le 95e percentile des temps de réponse du catalogue à la passerelle est inférieur à 300 ms avec 50 clients simultanés. | Exécuter un test de charge sur la lecture du catalogue et relever le p95. |
| Sécurité | Les mots de passe sont hachés avec Argon2id ; les livres importés par les utilisateurs et leurs transformations sont privés à leur propriétaire. Seuls les résultats dont la source/licence permet explicitement le partage peuvent être réutilisés entre utilisateurs, jamais le suivi d’une autre demande. Les sources externes sont allowlistées et leur licence est conservée. Aucun accès à un paywall, DRM ou compte tiers n’est contourné ; la passerelle refuse les routes internes et aucun secret réel n’est versionné. | Tester l’accès croisé à un livre privé et au suivi d’une demande ; vérifier qu’un résultat admissible est réutilisable depuis une nouvelle demande et qu’un résultat issu d’un fichier privé ne l’est jamais. |
| Fiabilité | Les demandes et leurs événements outbox sont écrits atomiquement. Une demande acceptée pendant une indisponibilité de Kafka atteint un état final après la reprise ; les redélivrances ne créent pas de doublon visible. | Arrêter le broker, soumettre une demande valide, le relancer puis vérifier le traitement. Rejouer un événement et vérifier l’unicité du résultat. |
| Capacité asynchrone | Une demande valide est acceptée en moins de 200 ms avec 500 demandes en attente. Le traitement peut passer de 1 à 6 workers sur le topic à 6 partitions. | Mesurer le délai d’acceptation, puis tester 1, 2 et 6 workers et vérifier qu’après redémarrage chaque demande atteint un état terminal sans doublon visible. |
| Accessibilité | La lecture et le suivi sont utilisables au clavier à 360 px de large. | Vérifier le focus, l’accès aux commandes et l’absence de défilement horizontal. |
| Interopérabilité | Les erreurs HTTP utilisent `application/problem+json`. La passerelle propage `x-request-id`. Chaque appel interservice a un timeout explicite. | Contrôler le type de contenu, le corps des erreurs, l’identifiant de corrélation et le comportement à l’expiration. |
| Maintenabilité | Chaque service peut être compilé et testé séparément et gère ses propres migrations lorsqu’il dispose d’une base. | Exécuter la compilation, les tests et les migrations de chaque service concerné. |

## Architecture et pile technique

Le navigateur passe par l’application Next.js et son BFF. Le BFF gère la session avec un cookie `HttpOnly` et appelle la passerelle en HTTP. La passerelle NestJS assure le routage, vérifie l’identité et transmet la corrélation. Les services appliquent leurs règles métier et accèdent à leurs propres données. Docker Compose lance l’environnement d’intégration local.

| Composant | Responsabilité | Pile et données |
| --- | --- | --- |
| Web et BFF | Recherche des sources, bibliothèque privée, lecture, suivi et lecteur audio | Next.js |
| Passerelle | Entrée HTTP, authentification, routage, limitation de débit et corrélation | NestJS, vérification JWT RS256 avec le JWKS d’Auth |
| Auth | Inscription, connexion, profil et clés de signature | NestJS, PostgreSQL |
| Catalogue | Fiches publiques, recherche des sources autorisées, provenance et disponibilité | NestJS, PostgreSQL |
| Contenu | Imports privés par utilisateur, contenus publics autorisés, chapitres, référentiel partagé des transformations admissibles et références de résultat par demande | NestJS, MongoDB et GridFS pour l’audio |
| Requêtes | Soumission, idempotence, états, historique et outbox | NestJS, PostgreSQL |
| Traitement | Production du résumé ou du WAV, enregistrement du résultat dans Contenu et publication du statut | Worker NestJS, Kafka en mode KRaft |

Les répertoires applicatifs sont `apps/web`, `apps/gateway`, `apps/auth`, `apps/catalogue`, `apps/contenu`, `apps/requetes` et `apps/traitement`. Les versions exactes restent à confirmer à l’initialisation des manifestes.

## Contrats d’intégration

Les routes exposées par la passerelle utilisent le préfixe `/api/v1`. Les méthodes, formats et droits sont définis dans [`contracts/api.md`](contracts/api.md) ; les événements sont définis dans [`contracts/events.md`](contracts/events.md). Les décisions d’architecture acceptées figurent dans [`adr/`](adr/).

- **Auth** — inscription, connexion et profil sous `/auth`.
- **Catalogue et sources** — fiches publiques sous `/livres`, recherche de sources sous `/sources/oeuvres` ; contenu personnel sous `/bibliotheque`.
- **Demandes et résultats** — soumission et suivi sous `/requetes`, accès aux résumés et flux audio sous `/resultats` et `/medias`.

La lecture est synchrone. Un fichier personnel n’est jamais envoyé au catalogue commun. L’import depuis une source autorisée est suivi de façon asynchrone et n’est publié au catalogue qu’après validation. Pour un résumé ou un audio, Requêtes enregistre la demande et son message à publier dans une même transaction, puis répond `202`. Les consommateurs supportent la redélivrance des messages ; les effets persistants sont idempotents et la livraison est au moins une fois, pas « exactly once ».

| Topic Kafka | Partitions | Clé | Échange |
| --- | --- | --- | --- |
| `mozart.contenu.imports-demandes` | 3 | `importId` | Contenu transmet une référence de source ou de fichier au worker ; aucun texte ni fichier ne transite dans Kafka. |
| `mozart.contenu.importe` | 3 | `bookId` | Contenu informe Catalogue d’une œuvre publique autorisée, avec provenance et licence vérifiées. |
| `mozart.requetes.soumises` | 6 | `requestId` | Requêtes transmet une tâche au worker. |
| `mozart.requetes.statuts` | 3 | `requestId` | Le worker transmet la progression ou l’issue du traitement à Requêtes. |

Chaque enveloppe d’événement porte un identifiant, une version et un
`correlationId`. Les imports et la projection publique enrichie utilisent
l’enveloppe v2 ; les événements v1 sans provenance/licence ne peuvent pas
rendre une œuvre visible dans le catalogue.

Les demandes, leurs statuts et leur historique sont privés à leur propriétaire.
Pour une œuvre issue d’une source autorisée, si la licence permet explicitement
le partage du résultat transformé, la sortie peut être conservée dans un
référentiel partagé et réutilisée quand un autre utilisateur demande le même
traitement. Chaque demande garde son propre suivi et sa propre référence de
résultat ; aucun utilisateur ne voit la demande d’un autre. Les fichiers
personnels et leurs transformations restent privés et ne sont jamais utilisés
dans ce référentiel.

## Jalons et recette

1. **Catalogue et lecture.** Vérifier l’inscription, la connexion, la recherche publique et la lecture d’un chapitre.
2. **Import.** Vérifier la recherche d’une œuvre via une source autorisée, l’import d’un fichier personnel privé et l’absence de ce dernier dans le catalogue public.
3. **Révision.** Vérifier le parcours complet, de la soumission à la lecture d’un résumé ou à l’écoute d’un audio, puis l’historique et l’isolation entre comptes.
4. **Intégration.** Exécuter les parcours de bout en bout avec les services réels, puis vérifier la charge, la reprise de Kafka et l’idempotence.

## Évolutions hors MVP

- Import PDF/EPUB avec extraction et segmentation en arrière-plan.
- Traduction, fiche de lecture, concepts et flashcards.
- Traitement batch, audio plus réaliste, observabilité et expériences de charge supplémentaires.
- Toute publication ou réutilisation de résultats au-delà du référentiel partagé défini par l’ADR-008 devra faire l’objet d’une décision documentée.

## Limites de l’environnement local

Le Compose local utilise un seul broker Kafka, un PostgreSQL et un replica set MongoDB à un nœud. Cette configuration sert au développement et à la démonstration ; elle ne constitue pas une preuve de haute disponibilité. Les imports binaires futurs via GridFS nécessiteront staging et réconciliation, car GridFS ne fournit pas de transaction multi-documents.
