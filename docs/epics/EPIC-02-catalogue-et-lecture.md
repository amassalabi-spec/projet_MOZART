# EPIC-02 — Catalogue et lecture

Permettre de trouver une œuvre issue d’une source autorisée et d’en lire les chapitres ; les fichiers privés restent dans la bibliothèque de leur propriétaire. Référence au [PRD](../PRD.md#exigences-fonctionnelles) · EF-02 et EF-03.

## STORY-02.1 — Consulter et rechercher des œuvres

**Priorité** · Indispensable

En tant que visiteur, je veux rechercher une œuvre du domaine public ou sous licence ouverte.

- **Étant donné** des œuvres provenant de sources autorisées et des imports encore en cours, **quand** je consulte le catalogue ou recherche une œuvre, **alors** seules les œuvres vérifiées et publiées apparaissent, avec leur source et licence, dans une liste paginée.
- **Étant donné** une recherche sans résultat, **quand** je la soumets, **alors** l’interface indique qu’aucune œuvre ne correspond.
- **Étant donné** une source externe non configurée ou une œuvre dont la licence n’est pas autorisée, **quand** je la recherche ou l’importe, **alors** elle n’est pas proposée à l’ingestion.

## STORY-02.2 — Ouvrir une fiche et voir les chapitres

**Priorité** · Indispensable

En tant que visiteur, je veux voir la fiche, la source, la licence et la liste des chapitres d’une œuvre publique autorisée.

- **Étant donné** une œuvre publiée, **quand** j’ouvre sa fiche depuis le catalogue, **alors** je vois sa provenance, sa licence et sa liste de chapitres.
- **Étant donné** un import en cours ou échoué, **quand** je consulte le catalogue public, **alors** l’œuvre n’est pas présentée comme disponible.

## STORY-02.3 — Lire le texte d’un chapitre

**Priorité** · Indispensable

En tant qu’utilisateur connecté, je veux ouvrir un chapitre public ou privé auquel j’ai accès.

- **Étant donné** une œuvre publiée et un chapitre existant, **quand** je sélectionne ce chapitre, **alors** son texte s’affiche.
- **Étant donné** un numéro de chapitre inconnu, **quand** je demande ce chapitre, **alors** l’API renvoie `404` et l’interface indique que le chapitre est introuvable.
- **Étant donné** un livre personnel appartenant à un autre compte, **quand** je demande un chapitre, **alors** l’API renvoie `404`.
