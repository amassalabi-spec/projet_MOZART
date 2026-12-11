# ADR-001 — Pile technique de l'atelier

- **Statut :** acceptée
- **Décision :** 10 décembre 2026

## Contexte

Le squelette et l'architecture détaillée initiaux proposaient Python/FastAPI,
PostgreSQL par service et MinIO. L'atelier MOZART demande Next.js/NestJS,
PostgreSQL, MongoDB, Kafka et Docker. L'équipe a confirmé cette dernière pile
pour le rendu.

## Décision

Adopter Node.js 26 LTS, TypeScript, Next.js 16 et NestJS. Garder PostgreSQL
pour les comptes, le catalogue et les demandes ; utiliser MongoDB pour les
chapitres et résultats, et GridFS pour les fichiers binaires. KafkaJS est le
client Kafka retenu. Docker Compose orchestre les dépendances en local.

## Conséquences

- Le squelette Python/MinIO précédent est remplacé par des espaces de travail
  Next.js/NestJS et une infrastructure PostgreSQL/MongoDB/Kafka.
- MongoDB local tourne en replica set à un nœud pour les transactions
  d'outbox ; GridFS n'est pas transactionnel et les uploads binaires exigent
  une stratégie de staging/réconciliation ; cela ne fournit aucune haute
  disponibilité.
- Les versions d'images sont verrouillées dans Compose ; les versions npm
  seront verrouillées par le lockfile avec Node.js 26.
- Toute proposition de retour à Python, ou de remplacement de Mongo/GridFS,
  nécessite un nouvel ADR et la validation de l'équipe/enseignant.

## Options écartées

- Python/FastAPI/MinIO : proposition de l'architecture détaillée précédente,
  non retenue après clarification avec l'équipe.
- Un seul PostgreSQL pour toutes les données : moins adapté au stockage
  chapitre/fichier demandé par le modèle de l'atelier.
