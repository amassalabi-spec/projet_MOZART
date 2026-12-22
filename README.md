# MOZART Lecture

MOZART Lecture est une application web de lecture et de révision. Les visiteurs
consultent les œuvres de sources autorisées. Les utilisateurs connectés peuvent
importer un texte privé, lire des chapitres et demander un résumé ou un audio.

## Documentation de référence

- [`docs/vision.md`](docs/vision.md) décrit les utilisateurs et les objectifs.
- [`docs/PRD.md`](docs/PRD.md) définit le périmètre et les critères
  d'acceptation.
- [`docs/architecture.md`](docs/architecture.md) décrit les flux et les
  frontières des services.
- [`docs/contracts/`](docs/contracts/) fixe les contrats HTTP et Kafka.
- [`docs/adr/`](docs/adr/) conserve les décisions d'architecture acceptées.
- [`docs/epics/`](docs/epics/) contient les epics et stories.
- [`AGENTS.md`](AGENTS.md) fixe les règles de contribution et d'architecture.

En cas de divergence, ne remplacez pas silencieusement les documents acceptés :
signalez le conflit et faites valider la décision avant de modifier un contrat.

## Pile et organisation

- Node.js 26, Next.js pour le web et son BFF, NestJS pour les API et workers.
- PostgreSQL pour Auth, Catalogue et Requêtes.
- MongoDB/GridFS pour Contenu et les médias.
- Kafka pour les traitements asynchrones.
- Docker Compose v2 pour le développement local.

```text
apps/web/        Interface Next.js et BFF
apps/gateway/    Passerelle HTTP NestJS
apps/auth/       Comptes et authentification
apps/catalogue/  Fiches et recherche
apps/contenu/    Import, chapitres et résultats
apps/requetes/   Demandes, historique et outbox
apps/traitement/ Worker Kafka
packages/        Types et configuration partagés
infra/           Dépendances locales et initialisation
```

## Démarrer MOZART

Docker Desktop avec Compose v2 suffit pour lancer les sept applications.
Les scripts de test sur l’hôte utilisent Node.js 26. Depuis PowerShell à la racine du dépôt, lancez les commandes suivantes.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d --build --wait --wait-timeout 360
docker compose ps -a
```

Ouvrez [MOZART Lecture](http://localhost:3000) avec le nom d’hôte `localhost`.
Les envois du navigateur doivent provenir de `WEB_ORIGIN`. Si vous changez
`WEB_PORT`, adaptez aussi cette origine. Les services d’initialisation de
MongoDB et de Kafka doivent finir avec le code 0.

| Composant | Adresse locale |
|---|---|
| Web et BFF | [localhost:3000](http://localhost:3000) |
| Passerelle | [localhost:3001/sante/pret](http://localhost:3001/sante/pret) |
| Kafka UI | [localhost:8090](http://localhost:8090) |
| Broker Kafka | `localhost:29092` |
| PostgreSQL | `localhost:5432` |
| MongoDB | `localhost:27017` |

Les ports publiés sont liés à `127.0.0.1`. Auth, Catalogue et Requêtes appliquent
leurs migrations au démarrage. `docker compose stop` conserve les conteneurs
et leurs données. Utilisez `docker compose start` pour les relancer.

### Essayer les deux parcours

1. Créez un compte et connectez-vous. Sur une base neuve, ouvrez **Sources**
   et importez *Les horloges du jardin*. La fiche apparaît dans **Catalogue**
   après validation de l’import et consommation de l’événement Kafka.
2. Dans **Bibliothèque**, importez un fichier personnel `.txt` en UTF-8 de
   10 MiB maximum. Seul votre compte peut le lire.
3. Ouvrez un chapitre, choisissez un résumé ou un audio puis **Suivre ma demande**.
   Le résumé extrait les premières phrases selon la longueur choisie.
   La voix eSpeak NG lit le texte en français ou en anglais. Elle ne le traduit pas.
   Les WAV dépassant 8 MiB sont refusés avec `AUDIO_TOO_LARGE`.

### Configuration locale

- Le fichier [de démonstration](infra/sources/manifest.json) décrit deux textes
  originaux de la source `atelier`. Le service `source-atelier` les sert sur
  le réseau Docker. Pour une autre source, configurez le manifeste,
  `ALLOWED_SOURCE_IDS` et les adresses `SOURCE_CONNECTORS` du worker.
  Un fichier personnel reste exclu de la projection publique.
- Compose active `AUDIO_ENABLED=true` dans Web, Requêtes et Traitement.
  Pour le désactiver, changez la valeur dans `.env` et recréez ces services.
  Un lancement hors Docker nécessite eSpeak NG et le même réglage dans les trois processus.
- Par défaut, Auth génère une clé RSA éphémère pour le développement.
  Après son redémarrage, reconnectez-vous. Pour garder une clé stable,
  fournissez `JWT_PRIVATE_KEY` au format PEM et réglez `AUTH_EPHEMERAL_KEYS=false`.
  `JWT_PREVIOUS_PUBLIC_KEY` permet de publier aussi la clé publique précédente.
- Les identifiants de `.env.example` sont fictifs. Gardez les secrets et
  documents privés hors du dépôt. Les scripts d’initialisation des bases
  créent les comptes lors du premier démarrage des volumes.

## Vérifier l’intégration

La [CI](.github/workflows/ci.yml) installe, compile et teste les sept applications,
contrôle les contrats et utilise PostgreSQL et MongoDB pour les suites
d’intégration. Elle exécute aussi le parcours HTTP et une panne Kafka.
Les commandes suivantes créent des données fictives. Utilisez un projet
Compose isolé avec les ports locaux libres. Arrêtez d’abord les éventuelles
instances occupant ces ports.

```powershell
$env:COMPOSE_PROJECT_NAME = "mozart-recette"
$env:LIMITE_REQUETES_PAR_MINUTE = "5000"
npm --prefix apps/traitement ci
docker compose --env-file .env.example up -d --build --wait --wait-timeout 360 web catalogue-imports contenu-outbox requetes-outbox requetes-statuts traitement
node e2e/smoke.mjs
node e2e/catalogue.mjs
node e2e/reprise.mjs
node e2e/capacite.mjs
docker compose --env-file .env.example stop
Remove-Item Env:COMPOSE_PROJECT_NAME, Env:LIMITE_REQUETES_PAR_MINUTE
```

| Scénario | Vérification |
|---|---|
| `smoke.mjs` | Deux comptes via le BFF, import privé et public, doublons, résumé, audio, accès croisés et partage autorisé. |
| `catalogue.mjs` | Après préchauffage, 500 lectures via la passerelle par groupes de 50. Le p95 doit rester sous 300 ms. |
| `reprise.mjs` | Arrêt et démarrage du même broker, sonde du worker, reprise de l’outbox et redélivrance du message. |
| `capacite.mjs` | Passage de 1 à 2 puis 6 workers et retour à 1. Le script mesure la soumission avec 500 demandes en attente puis vérifie les 501 résultats. |

## Travail en équipe

Le découpage proposé est dans [`docs/organisation.md`](docs/organisation.md).
Créez une issue par story, travaillez sur une branche dédiée et ouvrez une PR
vers `main`. Ne poussez pas directement sur `main`. Respectez les contrats
versionnés et les ADR acceptés avant de modifier une API ou un événement.
