# EPIC-05 — Résultats et historique

Permettre aux utilisateurs d’utiliser leurs résultats et de retrouver leurs demandes passées. Référence au [PRD](../PRD.md#exigences-fonctionnelles) · EF-06 et EF-07. Dépend de STORY-04.2 et de STORY-04.3.

## STORY-05.1 — Lire un résumé terminé

**Priorité** · Indispensable

En tant qu’utilisateur, je veux lire le résumé de ma demande pour réviser le chapitre.

- **Étant donné** une demande de résumé terminée qui m’appartient, **quand** j’ouvre le résultat depuis le suivi, **alors** le texte du résumé s’affiche.
- **Étant donné** le suivi ou l’historique d’un autre utilisateur, **quand** je tente de l’ouvrir, **alors** l’API renvoie `404` et aucune donnée de demande n’est révélée.
- **Étant donné** que ma demande porte sur une œuvre et une licence autorisant le partage du résultat transformé, **quand** un résultat identique existe, **alors** je peux le recevoir via ma propre demande sans voir le suivi de l’utilisateur qui l’a initialement produit.

## STORY-05.2 — Écouter un audio terminé

**Priorité** · Indispensable

En tant qu’utilisateur, je veux écouter le chapitre demandé et me déplacer dans l’enregistrement pour réécouter un passage.

- **Étant donné** une demande d’audio terminée qui m’appartient, **quand** j’ouvre le résultat, **alors** le lecteur peut lire l’enregistrement WAV.
- **Étant donné** un enregistrement auquel j’ai accès, **quand** le lecteur demande une plage valide, **alors** l’API renvoie `206` et les octets de la plage demandée.
- **Étant donné** le média d’une demande appartenant à un autre compte, **quand** j’essaie d’ouvrir son flux, **alors** l’API renvoie `404` et aucun octet du média n’est révélé.

## STORY-05.3 — Consulter son historique

**Priorité** · Souhaitable

En tant qu’utilisateur, je veux retrouver mes demandes pour reprendre ma révision.

- **Étant donné** des demandes appartenant à plusieurs utilisateurs, **quand** j’ouvre mon historique, **alors** seules mes demandes apparaissent avec leur état et je peux ouvrir leur suivi.
- **Étant donné** un compte qui n’a encore envoyé aucune demande, **quand** j’ouvre son historique, **alors** l’interface indique que la liste est vide.
