# EPIC-02 — Catalogue et lecture

Permettre de trouver une œuvre publiée et d’en lire les chapitres. Référence au [PRD](../PRD.md#exigences-fonctionnelles) · EF-02 et EF-03. La lecture du texte dépend de STORY-01.2.

## STORY-02.1 — Consulter et rechercher des œuvres

**Priorité** · Indispensable

En tant que visiteur, je veux rechercher une œuvre pour retrouver un livre étudié en cours.

- **Étant donné** des fiches publiées et des brouillons correspondant à ma recherche, **quand** je consulte le catalogue ou lance la recherche, **alors** seules les fiches publiées apparaissent, la recherche filtre les résultats et la liste est paginée.
- **Étant donné** une recherche sans résultat, **quand** je la soumets, **alors** l’interface indique qu’aucune œuvre ne correspond.

## STORY-02.2 — Ouvrir une fiche et voir les chapitres

**Priorité** · Indispensable

En tant que visiteur, je veux voir la fiche et la liste des chapitres pour repérer celui qui m’intéresse.

- **Étant donné** une œuvre publiée, **quand** j’ouvre sa fiche depuis le catalogue, **alors** je vois sa liste de chapitres.
- **Étant donné** l’identifiant d’une fiche qui est encore en brouillon, **quand** je tente de l’ouvrir depuis le catalogue public, **alors** son contenu reste inaccessible.

## STORY-02.3 — Lire le texte d’un chapitre

**Priorité** · Indispensable

En tant qu’étudiant connecté, je veux ouvrir un chapitre pour en lire le texte.

- **Étant donné** une œuvre publiée et un chapitre existant, **quand** je sélectionne ce chapitre, **alors** son texte s’affiche.
- **Étant donné** un numéro de chapitre inconnu, **quand** je demande ce chapitre, **alors** l’API renvoie `404` et l’interface indique que le chapitre est introuvable.
