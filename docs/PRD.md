# PRD — MOZART Lecture

## Objectif et périmètre

MOZART Lecture permet aux étudiants de lire les œuvres étudiées en cours et de réviser un chapitre à l’aide d’un résumé ou d’une version audio. Les enseignants publient des œuvres du domaine public. Les visiteurs peuvent rechercher un livre et créer un compte étudiant. Les usages et les critères de réussite sont définis dans la [vision du projet](vision.md).

La première version est une application web responsive. Elle couvre le catalogue public, les comptes étudiants, l’import des œuvres, la lecture par chapitre, la production de résumés et d’audios, le suivi des demandes et leur historique. L’application mobile native, les recommandations personnalisées et les annotations sont reportées.

## Exigences fonctionnelles

Les exigences indispensables définissent le parcours de livraison initial. L’historique fait partie du périmètre et peut être réalisé après le suivi individuel d’une demande.

| ID | Priorité | Fonctionnalité | Critères d’acceptation |
| --- | --- | --- | --- |
| EF-01 | Indispensable | Inscription et connexion | Un visiteur crée un compte étudiant et se connecte. Une inscription avec une adresse déjà utilisée renvoie `409`. |
| EF-02 | Indispensable | Catalogue et recherche | Un visiteur recherche une œuvre, consulte les résultats paginés et ouvre sa fiche. La recherche publique affiche les œuvres disponibles qui correspondent. Les brouillons restent masqués. |
| EF-03 | Indispensable | Lecture d’un chapitre | Un étudiant connecté sélectionne un chapitre et reçoit son texte. Un numéro de chapitre inconnu renvoie `404`. |
| EF-04 | Indispensable | Publication d’une œuvre | Un enseignant crée une fiche puis importe le texte UTF-8 d’une œuvre du domaine public. Après traitement de l’import, la fiche devient visible dans le catalogue. Un fichier dépassant 10 MiB renvoie `413`. |
| EF-05 | Indispensable | Demande et suivi | Un étudiant demande un résumé ou un audio pour un chapitre. La soumission renvoie `202` et une adresse de suivi. Deux soumissions avec la même clé d’idempotence et le même contenu pour le même compte, même simultanées, renvoient le même identifiant et ne créent ni demande ni événement d’outbox en double. Seul le propriétaire peut consulter le suivi ; un autre compte reçoit `404`. |
| EF-06 | Indispensable | Consultation du résultat | Le demandeur peut lire le résumé ou écouter l’audio une fois le traitement terminé. Les résultats et médias sont privés au demandeur ; un autre compte reçoit `404`. Une plage valide sur le flux WAV renvoie `206`. |
| EF-07 | Souhaitable | Historique personnel | L’étudiant retrouve ses demandes. Un accès direct à la demande privée d’un autre compte renvoie `404`. |

## Exigences non fonctionnelles

| Domaine | Exigence | Vérification |
| --- | --- | --- |
| Performance | Le 95e percentile des temps de réponse du catalogue à la passerelle est inférieur à 300 ms avec 50 clients simultanés. | Exécuter un test de charge sur la lecture du catalogue et relever le p95. |
| Sécurité | L’import est réservé aux enseignants. Les mots de passe sont hachés avec Argon2id ; les demandes, résultats et médias sont privés à leur propriétaire. La passerelle refuse les routes internes et aucun secret réel n’est versionné. | Tester l’import avec un compte étudiant, l’accès croisé au suivi et au résultat, ainsi que le refus d’une route interne ; effectuer une revue des secrets. |
| Fiabilité | Les demandes et leurs événements outbox sont écrits atomiquement. Une demande acceptée pendant une indisponibilité de Kafka atteint un état final après la reprise ; les redélivrances ne créent pas de doublon visible. | Arrêter le broker, soumettre une demande valide, le relancer puis vérifier le traitement. Rejouer un événement et vérifier l’unicité du résultat. |
| Capacité asynchrone | Une demande valide est acceptée en moins de 200 ms avec 500 demandes en attente. Le traitement peut passer de 1 à 6 workers sur le topic à 6 partitions. | Mesurer le délai d’acceptation, puis tester 1, 2 et 6 workers et vérifier qu’après redémarrage chaque demande atteint un état terminal sans doublon visible. |
| Accessibilité | La lecture et le suivi sont utilisables au clavier à 360 px de large. | Vérifier le focus, l’accès aux commandes et l’absence de défilement horizontal. |
| Interopérabilité | Les erreurs HTTP utilisent `application/problem+json`. La passerelle propage `x-request-id`. Chaque appel interservice a un timeout explicite. | Contrôler le type de contenu, le corps des erreurs, l’identifiant de corrélation et le comportement à l’expiration. |
| Maintenabilité | Chaque service peut être compilé et testé séparément et gère ses propres migrations lorsqu’il dispose d’une base. | Exécuter la compilation, les tests et les migrations de chaque service concerné. |

## Architecture et pile technique

Le navigateur passe par l’application Next.js et son BFF. Le BFF gère la session avec un cookie `HttpOnly` et appelle la passerelle en HTTP. La passerelle NestJS assure le routage, vérifie l’identité et transmet la corrélation. Les services appliquent leurs règles métier et accèdent à leurs propres données. Docker Compose lance l’environnement d’intégration local.

| Composant | Responsabilité | Pile et données |
| --- | --- | --- |
| Web et BFF | Catalogue, lecture, publication, suivi et lecteur audio | Next.js |
| Passerelle | Entrée HTTP, authentification, routage, limitation de débit et corrélation | NestJS, vérification JWT RS256 avec le JWKS d’Auth |
| Auth | Inscription, connexion, profil et clés de signature | NestJS, PostgreSQL |
| Catalogue | Fiches, recherche et mise à jour de la disponibilité après import | NestJS, PostgreSQL |
| Contenu | Import, chapitres, résumés et flux audio | NestJS, MongoDB et GridFS pour l’audio |
| Requêtes | Soumission, idempotence, états, historique et outbox | NestJS, PostgreSQL |
| Traitement | Production du résumé ou du WAV, enregistrement du résultat dans Contenu et publication du statut | Worker NestJS, Kafka en mode KRaft |

Les répertoires applicatifs sont `apps/web`, `apps/gateway`, `apps/auth`, `apps/catalogue`, `apps/contenu`, `apps/requetes` et `apps/traitement`. Les versions exactes restent à confirmer à l’initialisation des manifestes.

## Contrats d’intégration

Les routes exposées par la passerelle utilisent le préfixe `/api/v1`. Les méthodes, formats et droits sont définis dans [`contracts/api.md`](contracts/api.md) ; les événements sont définis dans [`contracts/events.md`](contracts/events.md). Les décisions d’architecture acceptées figurent dans [`adr/`](adr/).

- **Auth** — inscription, connexion et profil sous `/auth`.
- **Catalogue et contenu** — fiches et recherche sous `/livres`, import et lecture sous `/livres/{id}/contenu` et `/livres/{id}/chapitres`.
- **Demandes et résultats** — soumission et suivi sous `/requetes`, accès aux résumés et flux audio sous `/resultats` et `/medias`.

La lecture est synchrone. Pour un résumé ou un audio, Requêtes enregistre la demande et son message à publier dans une même transaction, puis répond `202`. Le worker récupère ensuite le travail via Kafka, enregistre le résultat dans Contenu et publie le statut. Les consommateurs supportent la redélivrance des messages ; les effets persistants sont idempotents et la livraison est au moins une fois, pas « exactly once ».

| Topic Kafka | Partitions | Clé | Échange |
| --- | --- | --- | --- |
| `mozart.contenu.importe` | 3 | `livreId` | Contenu informe Catalogue qu’un import est terminé. |
| `mozart.requetes.soumises` | 6 | `requeteId` | Requêtes transmet une tâche au worker. |
| `mozart.requetes.statuts` | 3 | `requeteId` | Le worker transmet la progression ou l’issue du traitement à Requêtes. |

Chaque enveloppe d’événement porte un identifiant, une version et un `correlationId`.

Chaque résultat est associé à la demande qui l’a produit et n’est accessible qu’à son propriétaire. Les demandes et leur suivi restent privés, même si plusieurs étudiants demandent un traitement identique.

## Jalons et recette

1. **Catalogue et lecture.** Vérifier l’inscription, la connexion, la recherche publique et la lecture d’un chapitre.
2. **Publication.** Vérifier qu’un enseignant peut créer une fiche, importer le texte et retrouver l’œuvre publiée dans le catalogue.
3. **Révision.** Vérifier le parcours complet, de la soumission à la lecture d’un résumé ou à l’écoute d’un audio, puis l’historique et l’isolation entre comptes.
4. **Intégration.** Exécuter les parcours de bout en bout avec les services réels, puis vérifier la charge, la reprise de Kafka et l’idempotence.

## Évolutions hors MVP

- Import PDF/EPUB avec extraction et segmentation en arrière-plan.
- Traduction, fiche de lecture, concepts et flashcards.
- Traitement batch, audio plus réaliste, observabilité et expériences de charge supplémentaires.
- Toute mutualisation interne de calcul devra préserver l’accès privé aux résultats et faire l’objet d’une décision documentée.

## Limites de l’environnement local

Le Compose local utilise un seul broker Kafka, un PostgreSQL et un replica set MongoDB à un nœud. Cette configuration sert au développement et à la démonstration ; elle ne constitue pas une preuve de haute disponibilité. Les imports binaires futurs via GridFS nécessiteront staging et réconciliation, car GridFS ne fournit pas de transaction multi-documents.
