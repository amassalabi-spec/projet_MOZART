# EPIC-05 — Résultats et historique

Permettre aux étudiants d’utiliser leurs résultats et de retrouver leurs demandes passées. Référence au [PRD](../PRD.md#exigences-fonctionnelles) · EF-06 et EF-07. Dépend de STORY-04.2 et de STORY-04.3.

## STORY-05.1 — Lire un résumé terminé

**Priorité** · Indispensable

En tant qu’étudiant, je veux lire le résumé demandé pour réviser le chapitre.

- **Étant donné** une demande de résumé terminée qui m’appartient, **quand** j’ouvre le résultat depuis le suivi, **alors** le texte du résumé s’affiche.
- **Étant donné** deux étudiants connectés dont les demandes référencent le même résumé générique, **quand** chacun ouvre son résultat, **alors** les deux lisent le résumé et chacun conserve l’accès à son propre suivi.

## STORY-05.2 — Écouter un audio terminé

**Priorité** · Indispensable

En tant qu’étudiant, je veux écouter le chapitre demandé et me déplacer dans l’enregistrement pour réécouter un passage.

- **Étant donné** une demande d’audio terminée qui m’appartient, **quand** j’ouvre le résultat, **alors** le lecteur peut lire l’enregistrement WAV.
- **Étant donné** un enregistrement auquel j’ai accès, **quand** le lecteur demande une plage valide, **alors** l’API renvoie `206` et les octets de la plage demandée.
- **Étant donné** un média générique issu d’une œuvre publique, **quand** un visiteur sans session tente d’en ouvrir le flux, **alors** la passerelle renvoie `401`.

## STORY-05.3 — Consulter son historique

**Priorité** · Souhaitable

En tant qu’étudiant, je veux retrouver mes demandes pour reprendre ma révision.

- **Étant donné** des demandes appartenant à plusieurs étudiants, **quand** j’ouvre mon historique, **alors** seules mes demandes apparaissent avec leur état et je peux ouvrir leur suivi.
- **Étant donné** un compte qui n’a encore envoyé aucune demande, **quand** j’ouvre son historique, **alors** l’interface indique que la liste est vide.
