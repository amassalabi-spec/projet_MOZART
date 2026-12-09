# AGENTS.md — MOZART Lecture

MOZART Lecture est une plateforme de lecture pour l’enseignement. Les visiteurs consultent le catalogue, les étudiants lisent des chapitres et demandent un résumé ou un audio, et les enseignants importent des œuvres du domaine public.

## Sources de travail

- Consulter `docs/vision.md`, `docs/PRD.md` et la story dans `docs/epics/` dès que ces documents sont disponibles. Utiliser les contrats du kit de l’atelier comme référence pour l’intégration et la recette.
- Consulter `atelier-microservices-overleaf/main.tex` pour les exigences, les responsabilités des services et les décisions proposées. Signaler les écarts entre les sources avant de modifier un contrat partagé.
- Pour la passerelle, lire `atelier-microservices-overleaf/.agents/skills/passerelle-mozart/SKILL.md`.

## Organisation du dépôt

- `apps/` contient les applications. `apps/web/` accueille l’interface Next.js et son BFF. `apps/gateway/` accueille le point d’entrée NestJS de l’API.
- Les dossiers `users-service`, `bookings-service`, `files-service` et `ai-service` viennent de l’exemple générique de la page 8 des consignes. Pour les noms et les responsabilités des applications à implémenter, suivre le PRD et le kit MOZART.
- `packages/` accueille les types, schémas et configurations partagés. Garder la logique métier dans le service qui en est responsable.
- `docs/` rassemble la vision, le PRD et les stories. `e2e/` accueille les scénarios de bout en bout.

## Architecture et contrats

- Utiliser Next.js pour le web, NestJS pour la passerelle et les services HTTP, Kafka pour les traitements asynchrones et Docker Compose pour l’intégration locale. Appliquer les versions définies dans le PRD et les manifestes du dépôt.
- Respecter les responsabilités de l’atelier. Auth gère les comptes, Catalogue les fiches et la recherche, Contenu les chapitres et les résultats, Requêtes le suivi des demandes et Traitement la génération des résumés et des audios. Chaque service accède à ses propres données. L’atelier utilise PostgreSQL pour les comptes, fiches et demandes, et MongoDB avec GridFS pour les contenus et l’audio.
- Conserver les routes publiques sous `/api/v1`, les erreurs HTTP au format Problem Details et la propagation de `x-request-id`. La passerelle vérifie l’identité et les services appliquent les droits métier, dont l’accès aux demandes du compte connecté.
- Pour les résumés et l’audio, conserver la soumission HTTP `202`, le suivi de statut et le traitement Kafka. Respecter les schémas d’événements et l’idempotence lors des nouvelles tentatives ou des redéliveries.
- Fournir les secrets par variables d’environnement. Utiliser des valeurs fictives dans les exemples de configuration et garder les jetons et clés hors des fichiers versionnés.

## Méthode de travail et validation

1. Suivre l’ordre vision, PRD, epics et stories, puis implémentation. Faire relire chaque document avant de passer à l’étape suivante.
2. Traiter une story à la fois. Relever ses critères d’acceptation et faire valider un plan court avant de coder.
3. Vérifier les critères avec les scripts disponibles dans le dépôt. Pour une modification interservice, contrôler les contrats et exécuter le parcours concerné avec les services réels dès qu’ils sont disponibles.
4. Indiquer les vérifications exécutées, leurs résultats et les validations encore nécessaires. Après relecture, regrouper le travail en un commit par story.
