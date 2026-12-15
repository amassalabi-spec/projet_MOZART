# Organisation du travail en équipe

Cette répartition sépare l'interface et les responsabilités backend. Les
numéros EF restent ceux du PRD : une même exigence peut nécessiter un travail
dans plusieurs lots.

## Lot A — Frontend

**Périmètre :** `apps/web`.

- Prendre en charge l'interface complète correspondant aux EF-01 à EF-08 :
  comptes, recherche de sources autorisées, bibliothèque privée, lecture,
  demandes, résultats et historique.
- Implémenter le BFF Next.js et la session navigateur `HttpOnly`.
- Utiliser des mocks alignés sur le PRD et les contrats validés pour avancer
  avant la disponibilité des APIs.
- Intégrer le frontend uniquement au BFF ; le BFF appelle la passerelle.

## Lot B — Identité, gateway et catalogue

**Périmètre :** `apps/gateway`, `apps/auth`, `apps/catalogue`.

- Implémenter l'inscription, la connexion et les données de compte (EF-01),
  sans rôle enseignant obligatoire.
- Implémenter le routage, la vérification d'identité et la corrélation à la
  passerelle.
- Implémenter le catalogue public, la recherche paginée et les connecteurs
  vers des sources configurées du domaine public/licences ouvertes (EF-02/08).
- Projeter uniquement les œuvres publiques autorisées après import réussi ;
  les livres privés utilisateur n’entrent jamais dans le catalogue.
- Coordonner avec le lot A sur les contrats consommés par le BFF.

## Lot C — Contenu et parcours asynchrones

**Périmètre :** `apps/contenu`, `apps/requetes`, `apps/traitement`.

- Implémenter la lecture et l’import de fichiers personnels en bibliothèque
  privée (EF-03/04).
- Implémenter les demandes, leur suivi, l'idempotence et l'historique
  (EF-05/07).
- Implémenter la génération et l'accès aux résultats (EF-06), avec outbox,
  Kafka et écritures idempotentes.
- Appliquer le plafond d'import de 10 MiB, garder les livres personnels et
  leurs transformations privés à leur propriétaire ; garder demandes et
  suivis privés. Les résultats de sources autorisant explicitement le partage
  peuvent être réutilisés depuis une nouvelle demande d'un autre utilisateur.
- Traiter l’import depuis une source autorisée en arrière-plan ; ne jamais
  récupérer une URL arbitraire ni publier un fichier personnel dans le catalogue.
- Coordonner les contrats de contenu, demandes et événements avec les lots A/B.

## Règles de collaboration

1. Avant de coder, assignez les issues et confirmez les contrats de la story.
2. Une story par branche, basée sur `main`, puis une pull request vers `main`.
3. Les changements de contrat ou de statut sont discutés et documentés avant
   que les producteurs et consommateurs soient modifiés.
4. Les secrets, fichiers `.env` et documents sans droit de redistribution ne
   sont jamais ajoutés à Git.
5. Chaque lot valide ses critères d'acceptation et les tests pertinents ; la
   recette de bout en bout est faite ensemble.

## Flux concret sur GitHub

Le dépôt partagé est
[`amassalabi-spec/projet_MOZART`](https://github.com/amassalabi-spec/projet_MOZART).
Après la fusion de la PR de fondation, chaque membre clone ce dépôt, sans créer
de fork (les collaborateurs ayant l'accès en écriture poussent leurs branches
sur ce dépôt) :

```bash
git clone https://github.com/amassalabi-spec/projet_MOZART.git
cd projet_MOZART
git switch main
git pull --ff-only origin main
```

Créez une issue par story, puis une branche à partir du `main` à jour.
Exemples conformes aux EF du PRD : `feat/EF-02-recherche-catalogue`,
`fix/EF-05-suivi-demande` ou `docs/guide-demarrage`. Une story acceptée
correspond à une branche, quel que soit le lot A, B ou C.

Quand le travail et ses tests sont prêts, poussez la branche sur le dépôt
commun (`origin`) et ouvrez sur GitHub une pull request de cette branche vers
`main`, en la reliant à l'issue :

```bash
git add chemin/du/fichier-modifie
git commit -m "feat(EF-02): recherche catalogue"
git push -u origin feat/EF-02-recherche-catalogue
```

Le push va sur `origin/feat/...`, jamais directement sur `main`. La PR exige
une approbation et le succès du contrôle `repository-checks` avant fusion.
Les force-push et la suppression de `main` sont interdits. Si un membre ne
peut pas pousser, le propriétaire du dépôt doit d'abord lui accorder l'accès
en écriture. Après une fusion, mettez `main` à jour avant la prochaine story :

```bash
git switch main
git pull --ff-only origin main
```
