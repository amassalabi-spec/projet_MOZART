# EPIC-01 — Comptes et accès

Permettre aux utilisateurs d’accéder à leur bibliothèque privée et aux parcours de révision. Référence au [PRD](../PRD.md#exigences-fonctionnelles) · EF-01/04.

## STORY-01.1 — Créer un compte utilisateur

**Priorité** · Indispensable

En tant que visiteur, je veux créer un compte pour accéder à ma bibliothèque et aux fonctions de révision.

- **Étant donné** une adresse disponible et des données valides, **quand** je valide l’inscription, **alors** un compte utilisateur est créé.
- **Étant donné** une adresse déjà enregistrée, **quand** je valide l’inscription avec cette adresse, **alors** l’API renvoie `409`, l’interface affiche un message et aucun doublon ne se crée.
- **Étant donné** un compte créé, **quand** son mot de passe est stocké, **alors** seul un hash Argon2id est conservé et le mot de passe en clair n’est pas écrit en base.

## STORY-01.2 — Se connecter

**Priorité** · Indispensable

En tant qu’utilisateur, je veux me connecter pour accéder à mon espace privé.

- **Étant donné** mon compte et mes identifiants valides, **quand** je me connecte, **alors** ma session s’ouvre et j’accède aux pages réservées.
- **Étant donné** des identifiants invalides, **quand** je me connecte, **alors** la connexion est refusée et aucune session ne s’ouvre.

## STORY-01.3 — Isoler la bibliothèque privée

**Priorité** · Indispensable

En tant qu’utilisateur, je veux que mes livres importés restent privés et que personne d’autre ne puisse les consulter.

- **Étant donné** un utilisateur connecté, **quand** il importe un fichier autorisé, **alors** le livre est associé à son compte et absent du catalogue public.
- **Étant donné** un autre compte ou une requête anonyme, **quand** il tente de lire le livre privé, **alors** l’API refuse l’accès sans révéler son existence (`401` anonyme, `404` autre compte).
- **Étant donné** un utilisateur connecté, **quand** il demande un résumé ou un audio, **alors** seul le propriétaire peut consulter le suivi ; les résultats de fichiers personnels restent privés, tandis que seuls les résultats de sources/licences autorisant leur partage peuvent être réutilisés à travers la demande propre d’un autre utilisateur.
