# EPIC-03 — Publication des œuvres

Permettre à un enseignant d’ajouter une œuvre du domaine public au catalogue. Référence au [PRD](../PRD.md#exigences-fonctionnelles) · EF-04. Dépend de STORY-01.3 pour les droits et de STORY-02.1 pour la vérification dans le catalogue.

## STORY-03.1 — Créer une fiche en brouillon

**Priorité** · Indispensable

En tant qu’enseignant, je veux créer une fiche pour préparer la publication d’une œuvre du domaine public.

- **Étant donné** une session enseignant et les informations requises, **quand** j’enregistre la fiche, **alors** elle est créée en brouillon et je peux passer à l’import.
- **Étant donné** une fiche en brouillon, **quand** un visiteur recherche l’œuvre, **alors** celle-ci reste masquée dans le catalogue public.

## STORY-03.2 — Importer et publier le texte

**Priorité** · Indispensable

En tant qu’enseignant, je veux importer le texte d’une œuvre pour mettre ses chapitres à la disposition des étudiants.

- **Étant donné** un brouillon et un fichier UTF-8 valide dans la limite de 2 Mo, **quand** j’importe le fichier, **alors** les chapitres sont enregistrés et la fiche devient visible après traitement de l’événement d’import par le Catalogue.
- **Étant donné** un fichier dépassant 2 Mo, **quand** je lance l’import, **alors** l’API renvoie `413` et le brouillon reste masqué.
