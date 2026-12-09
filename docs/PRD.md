# PRD — MOZART Lecture

## Objectif et périmètre

MOZART Lecture permet aux étudiants de lire les œuvres étudiées en cours et de réviser un chapitre à l’aide d’un résumé ou d’une version audio. Les enseignants publient des œuvres du domaine public. Les visiteurs peuvent rechercher un livre et créer un compte étudiant. Les usages et les critères de réussite sont définis dans la [vision du projet](vision.md).

La première version est une application web responsive. Elle couvre le catalogue public, les comptes étudiants, l’import des œuvres, la lecture par chapitre, la production de résumés et d’audios, le suivi des demandes et leur historique. L’application mobile native, les recommandations personnalisées et les annotations sont reportées.

## Exigences fonctionnelles

Les exigences indispensables définissent le parcours de livraison initial. L’historique fait partie du périmètre et peut être réalisé après le suivi individuel d’une demande.

| ID | Priorité | Fonctionnalité | Critères d’acceptation |
| --- | --- | --- | --- |
| EF-01 | Indispensable | Inscription et connexion | Un visiteur crée un compte étudiant et se connecte. Une inscription avec une adresse déjà utilisée renvoie `409`. |
| EF-02 | Indispensable | Catalogue et recherche | Un visiteur recherche une œuvre et ouvre sa fiche. La recherche publique affiche les œuvres disponibles qui correspondent. Les brouillons restent masqués. |
| EF-03 | Indispensable | Lecture d’un chapitre | Un étudiant connecté sélectionne un chapitre et reçoit son texte. Un numéro de chapitre inconnu renvoie `404`. |
| EF-04 | Indispensable | Publication d’une œuvre | Un enseignant crée une fiche puis importe le texte UTF-8 d’une œuvre du domaine public. Après traitement de l’import, la fiche devient visible dans le catalogue. Un fichier dépassant 2 Mo renvoie `413`. |
| EF-05 | Indispensable | Demande et suivi | Un étudiant demande un résumé ou un audio pour un chapitre. La soumission renvoie `202` et une adresse de suivi. Deux soumissions avec la même clé d’idempotence pour le même compte, même simultanées, renvoient le même identifiant et créent une seule demande et une seule entrée d’outbox. |
| EF-06 | Indispensable | Consultation du résultat | Le demandeur peut lire le résumé ou écouter l’audio une fois le traitement terminé. Une plage valide sur le flux WAV renvoie `206`. |
| EF-07 | Souhaitable | Historique personnel | L’étudiant retrouve ses demandes. Un accès direct à la demande privée d’un autre compte renvoie `404`. |

## Exigences non fonctionnelles

| Domaine | Exigence | Vérification |
| --- | --- | --- |
| Performance | Le 95e percentile des temps de réponse du catalogue à la passerelle est inférieur à 300 ms avec 50 clients simultanés. | Exécuter un test de charge sur la lecture du catalogue et relever le p95. |
| Sécurité | L’import est réservé aux enseignants. Les demandes sont privées. Les résultats et médias génériques d’œuvres publiques sont accessibles aux comptes connectés. La passerelle refuse les routes internes. | Tester l’import avec un compte étudiant, l’accès croisé à une demande, la lecture anonyme d’un média et le refus d’une route interne. |
| Fiabilité | Une demande acceptée pendant une indisponibilité de Kafka atteint un état final après la reprise. Une redélivrance ne crée pas de résultat en double. | Arrêter le broker, soumettre une demande valide, le relancer puis vérifier le traitement. Rejouer un événement et vérifier l’unicité du résultat. |
| Accessibilité | La lecture et le suivi sont utilisables au clavier à 360 px de large. | Vérifier le focus, l’accès aux commandes et l’absence de défilement horizontal. |
| Interopérabilité | Les erreurs HTTP utilisent `application/problem+json`. La passerelle propage `x-request-id`. | Contrôler le type de contenu, le corps des erreurs et l’identifiant de corrélation sur les réponses. |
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

Les routes exposées par la passerelle utilisent le préfixe `/api/v1`. Les méthodes, formats et droits détaillés suivent les contrats de référence du kit MOZART.

- **Auth** — inscription, connexion et profil sous `/auth`.
- **Catalogue et contenu** — fiches et recherche sous `/livres`, import et lecture sous `/livres/{id}/contenu` et `/livres/{id}/chapitres`.
- **Demandes et résultats** — soumission et suivi sous `/requetes`, accès aux résumés et flux audio sous `/resultats` et `/medias`.

La lecture est synchrone. Pour un résumé ou un audio, Requêtes enregistre la demande et son message à publier dans une même transaction, puis répond `202`. Le worker récupère ensuite le travail via Kafka, enregistre le résultat dans Contenu et publie le statut. Les consommateurs supportent la redélivrance des messages.

| Topic Kafka | Partitions | Clé | Échange |
| --- | --- | --- | --- |
| `mozart.contenu.importe` | 3 | `livreId` | Contenu informe Catalogue qu’un import est terminé. |
| `mozart.requetes.soumises` | 6 | `requeteId` | Requêtes transmet une tâche au worker. |
| `mozart.requetes.statuts` | 3 | `requeteId` | Le worker transmet la progression ou l’issue du traitement à Requêtes. |

Chaque enveloppe d’événement porte un identifiant, une version et un `correlationId`.

L’atelier décrit la mutualisation des sorties génériques. Deux demandes pour le même livre, le même chapitre, le même type de résultat, la même révision du contenu et la même version de l’algorithme ou de la voix peuvent référencer un résultat commun. Chaque demande conserve son propriétaire. Après réimport, la nouvelle révision déclenche un nouveau calcul à la prochaine demande.

## Jalons et recette

1. **Catalogue et lecture.** Vérifier l’inscription, la connexion, la recherche publique et la lecture d’un chapitre.
2. **Publication.** Vérifier qu’un enseignant peut créer une fiche, importer le texte et retrouver l’œuvre publiée dans le catalogue.
3. **Révision.** Vérifier le parcours complet, de la soumission à la lecture d’un résumé ou à l’écoute d’un audio, puis l’historique et l’isolation entre comptes.
4. **Intégration.** Exécuter les parcours de bout en bout avec les services réels, puis vérifier la charge, la reprise de Kafka et l’idempotence.

## Risque identifié

Une panne Kafka pendant l’import peut laisser des chapitres enregistrés alors que la fiche reste en brouillon. Vérifier ce scénario lors de l’intégration. L’ajout d’une outbox côté Contenu reste une décision d’architecture à valider avec le kit de référence.
