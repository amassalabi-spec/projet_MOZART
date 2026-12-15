# ADR-004 — Limite d’import texte du MVP

- **Statut :** acceptée
- **Décision :** 11 décembre 2026

## Contexte

Le PRD initial et l’EPIC-03 fixaient un plafond de 2 Mo, tandis que le contrat
API et l’architecture de travail prévoyaient 10 MiB. L’équipe doit appliquer
une limite unique à l’interface, à la passerelle et au service `content`.

## Décision

Le fichier texte UTF-8 importé dans le MVP est limité à 10 MiB. Tout fichier
plus grand est refusé avec `413` avant son stockage ou son traitement.

## Conséquences

- Le PRD, l’EPIC-03 et le contrat API utilisent le même plafond.
- Le service propriétaire valide lui-même le type et la taille ; une limite
  côté interface ne remplace pas cette validation.
- Les formats PDF/EPUB et les fichiers binaires sont hors MVP et feront l’objet
  d’une décision et d’un flux de traitement séparés.
