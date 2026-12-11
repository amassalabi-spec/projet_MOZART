# ADR-002 — Frontières des services et propriété des données

- **Statut :** acceptée
- **Décision :** 10 décembre 2026

## Contexte

Les membres doivent développer en parallèle sans créer de dépendance aux
schémas internes des autres services. Le projet comprend une interface, des
comptes, un catalogue, du contenu volumineux et des demandes longues.

## Décision

Adopter les frontières `web`, `gateway`, `auth`, `catalog`, `content`,
`requests` et `processing`. Chaque service est seul propriétaire de ses
données. `processing` reste sans base métier : il lit et écrit par Kafka et
les routes internes idempotentes de `content`.

## Conséquences

- Le catalogue maintient sa propre projection PostgreSQL à partir de
  `mozart.contenu.importe`.
- Le service `requests` est l'unique propriétaire du statut des demandes.
- Les interfaces entre lots sont les contrats HTTP/Kafka versionnés.
- Les services peuvent être scindés davantage si les besoins de déploiement ou
  de charge le justifient, sans créer maintenant des microservices vides.

## Options écartées

- Les dix services métier de l'architecture précédente : trop de frontières
  prématurées pour le parcours minimal à démontrer.
- Une base commune directement consultée par les workers : couplage de schéma
  et intégrité des frontières impossibles à vérifier.
