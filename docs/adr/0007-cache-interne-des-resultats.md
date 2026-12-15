# ADR-007 — Cache interne des résultats de traitement

- **Statut :** remplacée par l'ADR-008
- **Décision :** 15 décembre 2026

## Contexte

Plusieurs utilisateurs peuvent demander le même résumé ou audio pour une œuvre
du catalogue. Recalculer chaque sortie augmente le coût et le délai, mais
partager directement un résultat contredirait l'ADR-005 : le suivi et le
résultat visibles restent privés à chaque demande.

## Décision

- `content` maintient un cache interne, non publié et non accessible par les
  routes publiques. Seuls les résultats de livres du catalogue public dont la
  provenance et la licence autorisent explicitement le stockage et la
  réutilisation sont admissibles.
- `catalog` reste propriétaire de l'évaluation de la source et de la licence ;
  `content` consulte cette décision distincte de l'admissibilité à la
  publication avant de lire ou d'alimenter le cache.
- Les fichiers et livres importés par les utilisateurs sont exclus du cache
  partagé, même si leur empreinte ou leur texte correspond à un autre contenu.
- La clé canonique est `(bookId, contentVersion, chapterNumber, task,
  normalizedOptions, processorVersion)`. Elle inclut la version du contenu,
  les options de traitement normalisées et la version du modèle/prompt/
  paramètres de génération. `userId` et `requestId` ne font pas partie de la
  clé de cache afin de permettre le réemploi entre demandes admissibles.
- À chaque demande, `content` crée ou résout un enregistrement de résultat
  privé rattaché au `requestId` et au `userId` courant. Sur un cache hit, cet
  enregistrement référence le contenu calculé sans exposer la clé ou
  l'identifiant du cache. Les contrôles de propriétaire d'ADR-005 s'appliquent
  sans exception.
- Sur un cache miss, le worker produit le résultat et `content` écrit de façon
  idempotente le résultat privé ainsi que l'entrée du cache si elle est
  admissible. Pour les médias GridFS, la référence de cache n'est publiée
  qu'après validation du média selon le cycle staging/validation. Les demandes
  simultanées restent indépendantes ; l'unicité de la clé évite les entrées
  visibles en double, sans promettre qu'un calcul simultané n'aura jamais lieu
  deux fois.
- Une mise à jour du contenu, une licence retirée ou un changement
  d'admissibilité invalide l'entrée. Le cache est une optimisation supprimable
  et ne constitue jamais la source de vérité des demandes ou résultats privés.

## Conséquences

- `content` possède les documents du cache et les références privées aux
  résultats ; `requests` demeure seul propriétaire des statuts et historiques.
- Le worker vérifie le cache par l'API interne de `content`, jamais par un
  accès direct à MongoDB/GridFS. Kafka ne transporte ni résultat, ni clé ou
  identifiant de cache.
- Le résultat affiché peut être identique à celui d'un autre utilisateur,
  mais son URL, sa référence de demande et ses droits d'accès restent propres
  au demandeur.
- Le catalogue/ingestion doit fournir à `content` une décision fiable
  d'admissibilité à la réutilisation, fondée sur la licence et la provenance.

## Options écartées

- Exposer directement un résultat partagé : cela révélerait le résultat et
  contournerait les contrôles d'accès par demande.
- Mettre en cache des livres importés par les utilisateurs : les droits et la
  confidentialité de ces fichiers ne sont pas vérifiables pour un partage
  entre comptes.
- Inclure un `userId` dans la clé : cela empêcherait le réemploi entre
  utilisateurs et ne fournirait aucune protection supplémentaire à la place
  des enregistrements privés par demande.
