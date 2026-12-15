# ADR-005 — Accès privé aux résultats

- **Statut :** acceptée, règle sur le partage des artefacts remplacée par l’ADR-008
- **Décision :** 11 décembre 2026

## Contexte

Le PRD initial et l’EPIC-05 permettaient de partager un résultat générique
entre plusieurs comptes connectés. Le parcours de suivi, les résultats et les
médias doivent maintenant appliquer la même règle de confidentialité.

## Décision

Chaque résumé ou média du MVP appartient à la demande qui l’a produit et n’est
accessible qu’à son demandeur. Un autre compte reçoit `404`, sans contenu ni
métadonnée révélatrice. Le statut et l’historique de chaque demande restent
également privés.

## Conséquences

- `content` conserve l’identifiant du propriétaire avec le résultat et vérifie
  cet identifiant sur les routes publiques.
- Le worker transmet le `userId` issu de l’événement de demande lors de
  l’enregistrement idempotent du résultat.
- Une éventuelle mutualisation interne de calcul ne peut pas rendre le
  résultat accessible à un autre compte et nécessitera une décision dédiée.
