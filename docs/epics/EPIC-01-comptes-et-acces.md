# EPIC-01 — Comptes et accès

Permettre aux étudiants d’accéder aux parcours privés et appliquer les autorisations par rôle. Référence au [PRD](../PRD.md#exigences-fonctionnelles) · EF-01.

## STORY-01.1 — Créer un compte étudiant

**Priorité** · Indispensable

En tant que visiteur, je veux créer un compte étudiant pour accéder aux fonctionnalités de lecture.

- **Étant donné** une adresse disponible et des données valides, **quand** je valide l’inscription, **alors** un compte étudiant est créé.
- **Étant donné** une adresse déjà enregistrée, **quand** je valide l’inscription avec cette adresse, **alors** l’API renvoie `409`, l’interface affiche un message et aucun doublon ne se crée.
- **Étant donné** un compte créé, **quand** son mot de passe est stocké, **alors** seul un hash Argon2id est conservé et le mot de passe en clair n’est pas écrit en base.

## STORY-01.2 — Se connecter

**Priorité** · Indispensable

En tant qu’étudiant, je veux me connecter pour accéder à mon espace de lecture.

- **Étant donné** mon compte et mes identifiants valides, **quand** je me connecte, **alors** ma session s’ouvre et j’accède aux pages réservées.
- **Étant donné** des identifiants invalides, **quand** je me connecte, **alors** la connexion est refusée et aucune session ne s’ouvre.

## STORY-01.3 — Protéger les opérations réservées

**Priorité** · Indispensable

En tant qu’enseignant, je veux que la publication soit réservée aux comptes autorisés pour protéger le catalogue.

- **Étant donné** une requête sans session valide, **quand** elle atteint une route réservée, **alors** la passerelle renvoie `401`.
- **Étant donné** un compte étudiant connecté, **quand** il tente de créer une fiche ou d’importer une œuvre, **alors** le service refuse l’opération et aucune donnée de publication ne change.
- **Étant donné** un compte enseignant connecté et des données valides, **quand** il effectue ces opérations, **alors** les droits d’accès lui permettent de poursuivre.
