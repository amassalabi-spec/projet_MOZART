# AGENTS.md — MOZART Lecture

MOZART Lecture est une plateforme de lecture pour l’enseignement. Les visiteurs consultent le catalogue, les étudiants lisent des chapitres et demandent un résumé ou un audio, et les enseignants importent des œuvres du domaine public.

## Sources de travail

- Consulter `docs/vision.md`, `docs/PRD.md`, la story dans `docs/epics/` et les ADR acceptés avant de commencer. Lire `docs/contracts/api.md` avant de modifier une route et `docs/contracts/events.md` avant de modifier un événement Kafka.
- Sur le poste de l’atelier, consulter `../atelier-microservices-overleaf/main.tex` pour les exigences, les responsabilités des services et les décisions proposées.
- Pour la passerelle, utiliser le skill du dépôt `.agents/skills/passerelle-mozart/SKILL.md`.

## Sessions Codex et rendu

Ouvrir Codex à la racine de ce dépôt pour chaque séance. Après la séance et avant le rendu, lancer `./scripts/export-codex-sessions.ps1` depuis PowerShell. Le script conserve une copie locale des journaux JSONL associés à cette racine dans `codex_sessions/sessions/`. Relancer l’export sur chaque poste utilisé et réunir les copies pour le rendu.

Pour préparer l’archive, inclure les sessions du projet, le dossier Git, le code, la documentation, ce fichier et le skill de la passerelle. Relire les journaux avant remise, car ils peuvent contenir des échanges et des sorties de commandes.

## Organisation du dépôt

- `apps/` contient les applications. `apps/web/` accueille l’interface Next.js et son BFF. `apps/gateway/` accueille le point d’entrée NestJS de l’API.
- Sous `apps/`, `auth/` gère les comptes, `catalogue/` les fiches, `contenu/` les chapitres et médias, et `requetes/` les demandes et leur suivi. Le worker `traitement/` consomme les soumissions Kafka et produit les résumés et les audios.
- `packages/` accueille les types, schémas et configurations partagés. Garder la logique métier dans le service qui en est responsable.
- `docs/` rassemble la vision, le PRD, l’architecture, les contrats API/Kafka, les ADR et les stories. `e2e/` accueille les scénarios de bout en bout.

## Architecture et contrats

- Utiliser Next.js pour le web, NestJS pour la passerelle et les services HTTP, Kafka pour les traitements asynchrones et Docker Compose pour l’intégration locale. Appliquer les versions définies dans le PRD et les manifestes du dépôt.
- Respecter les responsabilités de l’atelier. Auth gère les comptes, Catalogue les fiches et la recherche, Contenu les chapitres et les résultats, Requêtes le suivi des demandes et Traitement la génération des résumés et des audios. Chaque service accède à ses propres données. L’atelier utilise PostgreSQL pour les comptes, fiches et demandes, et MongoDB avec GridFS pour les contenus et l’audio.
- Conserver les routes publiques sous `/api/v1`, les erreurs HTTP au format Problem Details et la propagation de `x-request-id`. La passerelle vérifie l’identité et les services appliquent les droits métier : seul le propriétaire peut consulter une demande ou son résultat ; les accès croisés répondent `404`.
- Pour les résumés et l’audio, conserver la soumission HTTP `202`, le suivi de statut et le traitement Kafka. Respecter les schémas d’événements et l’idempotence lors des nouvelles tentatives ou des redéliveries.
- Fournir les secrets par variables d’environnement. Utiliser des valeurs fictives dans les exemples de configuration et garder les jetons et clés hors des fichiers versionnés.

## Méthode de travail et validation

1. Suivre l’ordre vision, PRD, epics et stories, puis implémentation. Faire relire chaque document avant de passer à l’étape suivante.
2. Traiter une story à la fois. Relever ses critères d’acceptation et faire valider un plan court avant de coder.
3. Vérifier les critères avec les scripts disponibles dans le dépôt. Pour une modification interservice, contrôler les contrats et exécuter le parcours concerné avec les services réels dès qu’ils sont disponibles.
4. Indiquer les vérifications exécutées, leurs résultats et les validations encore nécessaires. Après relecture, regrouper le travail en un commit par story.
