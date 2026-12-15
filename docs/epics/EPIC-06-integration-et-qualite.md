# EPIC-06 — Intégration et qualité

Vérifier les parcours avec les services réels et mesurer les exigences de qualité du [PRD](../PRD.md#exigences-non-fonctionnelles). Exécuter chaque scénario dès que le parcours concerné est intégré.

## STORY-06.1 — Lancer et vérifier les services

**Priorité** · Indispensable

En tant que membre de l’équipe, je veux lancer l’environnement local pour vérifier le fonctionnement des services ensemble.

- **Étant donné** la configuration locale et les services du parcours, **quand** je lance Docker Compose, **alors** je peux rechercher une œuvre autorisée, importer un fichier privé, lire un chapitre, puis demander et consulter un résultat.
- **Étant donné** les applications du dépôt, **quand** je les compile et les teste séparément, **alors** chacune passe ses vérifications et les services disposant d’une base appliquent leurs propres migrations.

## STORY-06.2 — Vérifier les contrats de la passerelle

**Priorité** · Indispensable

En tant que membre de l’équipe, je veux des erreurs cohérentes et corrélées pour diagnostiquer les appels entre services.

- **Étant donné** un appel géré par la passerelle qui aboutit à une erreur HTTP, **quand** je vérifie la réponse, **alors** elle respecte Problem Details, utilise `application/problem+json` et contient `x-request-id`.
- **Étant donné** un identifiant `x-request-id` valide sur un appel public, **quand** la passerelle relaie l’appel, **alors** elle le transmet au service et le restitue dans la réponse.
- **Étant donné** une route interne, **quand** un client tente de l’appeler par la passerelle, **alors** la passerelle refuse l’accès et ne relaie pas l’appel.
- **Étant donné** un service appelé qui ne répond pas avant le délai configuré, **quand** la requête expire, **alors** l’appel échoue explicitement et ne reste pas bloqué sans limite.

## STORY-06.3 — Vérifier la reprise et les redélivrances Kafka

**Priorité** · Indispensable

En tant qu’utilisateur, je veux retrouver le résultat de ma demande après une interruption du traitement.

- **Étant donné** une indisponibilité du broker et une demande valide acceptée, **quand** Kafka redémarre et que le relais publie le message conservé, **alors** la demande atteint un état final.
- **Étant donné** une demande déjà traitée, **quand** son événement de soumission est redélivré, **alors** aucun second résultat n’est créé et le statut final est conservé.

## STORY-06.4 — Mesurer le temps de réponse du catalogue

**Priorité** · Indispensable

En tant que visiteur, je veux que la consultation du catalogue reste rapide quand plusieurs personnes l’utilisent.

- **Étant donné** un catalogue peuplé et 50 clients simultanés, **quand** je mesure les lectures du catalogue à la passerelle, **alors** le p95 mesuré est inférieur à 300 ms.

## STORY-06.5 — Utiliser la lecture et le suivi au clavier

**Priorité** · Indispensable

En tant qu’utilisateur qui navigue au clavier, je veux pouvoir lire un chapitre et consulter le suivi sur un écran étroit.

- **Étant donné** une fenêtre de 360 px de large, **quand** je parcours les pages de lecture et de suivi au clavier, **alors** les commandes sont accessibles, le focus est visible et le contenu ne demande aucun défilement horizontal.

## STORY-06.6 — Vérifier l’acceptation asynchrone et l’échelle des workers

**Priorité** · Indispensable

En tant que membre de l’équipe, je veux vérifier que l’API accepte rapidement les demandes et que le traitement utilise les partitions Kafka disponibles.

- **Étant donné** 500 demandes en attente de traitement, **quand** un utilisateur soumet une nouvelle demande valide, **alors** l’API répond en moins de 200 ms sans attendre un worker.
- **Étant donné** un topic de demandes à 6 partitions, **quand** je lance 1, 2 puis 6 workers dans le même groupe, **alors** au plus 1, 2 puis 6 workers consomment activement, et toutes les demandes atteignent un état terminal sans résultat visible en double.
