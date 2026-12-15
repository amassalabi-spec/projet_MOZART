# ADR-006 — Sources autorisées et bibliothèque privée

- **Statut :** acceptée
- **Décision :** 11 décembre 2026

## Contexte

Le parcours initial réservait l'import et la publication à un rôle enseignant.
Le produit doit plutôt permettre à chaque utilisateur de lire ses propres
fichiers, tout en proposant un catalogue commun dont les œuvres peuvent être
redistribuées légalement. Les deux flux ne doivent pas se confondre.

## Décision

- Tout utilisateur connecté peut importer un fichier texte qu'il a le droit
  d'utiliser. Ces livres et leurs chapitres sont privés à leur propriétaire,
  même si le contenu est techniquement accessible aux workers via l'API interne.
- Le catalogue public ne contient que les œuvres récupérées depuis des sources
  configurées du domaine public ou sous licence ouverte, après vérification de
  la provenance et de la licence. Les fiches affichent ces informations.
- L'ingestion externe accepte uniquement des identifiants appartenant aux
  connecteurs configurés, jamais une URL arbitraire. Aucun paywall, DRM ou
  authentification tierce n'est contourné.
- Les fichiers et textes ne transitent pas dans Kafka. Les messages ne portent
  que des identifiants et références internes. Seuls les imports publics
  finalisés produisent l'événement de projection `contenu.importe` ; les
  imports privés n'atteignent jamais le catalogue.
- Les imports longs sont suivis par `content` et traités via Kafka ; `requests`
  reste seul propriétaire du statut des demandes de résumé/audio.

## Conséquences

- Le rôle enseignant n'est pas nécessaire au MVP ; `auth` n'a pas à fournir de
  privilège d'édition de catalogue à des utilisateurs ordinaires.
- `content` vérifie le propriétaire de chaque livre privé pour la lecture et
  l'accès croisé répond `404`.
- Le catalogue conserve les métadonnées de provenance/licence dans sa propre
  projection ; il ne lit pas la base de `content`.
- Les événements d'import et la projection publique enrichie utilisent le
  contrat Kafka v2 ; les consommateurs ne rendent pas visibles les événements
  v1 qui ne prouvent pas la provenance et la licence.
- Les connecteurs de sources et leurs licences doivent être configurés et
  testés avant d'activer la recherche ou l'ingestion correspondante.

## Options écartées

- Rendre publics par défaut les fichiers envoyés par les utilisateurs :
  incompatible avec la confidentialité attendue et les droits variables.
- Accepter des URL arbitraires pour importer une œuvre : provenance difficile
  à valider et surface de sécurité excessive.
- Mélanger le statut d'import au statut d'une demande de résumé/audio :
  viole la propriété métier de `requests` et complique les transitions.
