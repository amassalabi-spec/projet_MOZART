# EPIC-03 — Publication des œuvres

Permettre à un utilisateur de récupérer une œuvre depuis une source autorisée ou d’importer un fichier personnel privé. Référence au [PRD](../PRD.md#exigences-fonctionnelles) · EF-04/08. Dépend de STORY-02.1 pour les sources et de STORY-01.3 pour l’isolation de la bibliothèque privée.

## STORY-03.1 — Importer une œuvre depuis une source autorisée

**Priorité** · Indispensable

En tant qu’utilisateur, je veux choisir une œuvre trouvée dans une source configurée et autorisée afin de la lire dans l’application.

- **Étant donné** une œuvre exposée par une source autorisée avec une licence connue, **quand** je demande son import, **alors** l’API répond `202` et fournit une ressource de suivi.
- **Étant donné** un import en cours, **quand** son contenu et sa provenance sont validés, **alors** l’œuvre est publiée au catalogue avec source, licence et attribution.
- **Étant donné** une source inconnue, une licence non autorisée ou un import invalide, **quand** l’import est tenté, **alors** aucun contenu n’est publié.
- L’ingestion utilise un identifiant de source configuré, pas une URL arbitraire ; aucun accès à un paywall, DRM ou compte tiers n’est contourné.

## STORY-03.2 — Importer un fichier dans sa bibliothèque privée

**Priorité** · Indispensable

En tant qu’utilisateur connecté, je veux importer un fichier texte que j’ai le droit d’utiliser afin de le lire dans ma bibliothèque privée.

- **Étant donné** une session valide et un fichier `.txt` UTF-8 valide de 10 MiB maximum, **quand** je l’importe, **alors** le contenu est découpé en chapitres et associé à mon compte.
- **Étant donné** un fichier dépassant 10 MiB ou invalide, **quand** je lance l’import, **alors** l’API renvoie `413` ou `415` et ne stocke aucun contenu partiel.
- **Étant donné** un livre personnel importé, **quand** un visiteur ou un autre compte consulte le catalogue ou le livre, **alors** le livre n’apparaît pas publiquement et l’accès croisé reçoit `404`.
- Un import privé ne produit aucun événement qui le rende visible dans la projection du catalogue public.
