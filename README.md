# MOZART Lecture

MOZART Lecture est une application web de lecture et de révision. Les visiteurs
recherchent des œuvres, les étudiants lisent des chapitres et demandent des
résumés ou des audios, et les enseignants publient des œuvres du domaine public.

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

## Démarrer les dépendances locales

Prérequis : Docker Desktop avec Compose v2, Node.js 26 et Git. Sur PowerShell,
créez `.env` sans écraser un fichier local existant, puis démarrez la stack :

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d
docker compose ps
```

| Composant | Adresse locale |
|---|---|
| Kafka UI | http://localhost:8090 |
| Kafka (client hôte) | `localhost:29092` |
| PostgreSQL | `localhost:5432` |
| MongoDB | `localhost:27017` |

Les ports publiés sont liés à `127.0.0.1` et ne sont donc pas accessibles
depuis les autres machines du réseau. Les valeurs d'hôte Kafka et Kafka UI
peuvent être remplacées dans `.env` avec `KAFKA_HOST_PORT` et `KAFKA_UI_PORT` ;
les clients Kafka exécutés sur l'hôte doivent utiliser le port configuré.

Raccourcis disponibles : `make help`, `make up`, `make ps`, `make logs`,
`make check`, `make test` et `make down`. L'arrêt normal conserve les volumes.
Les scripts d'initialisation SQL/Mongo ne s'exécutent qu'à la création des
volumes.

Pour préparer les tests du service Contenu, installez ses dépendances une fois
depuis PowerShell :

```powershell
Push-Location apps\contenu
npm ci
Pop-Location
```

Pour le service Requêtes, installez ses dépendances puis appliquez ses
migrations PostgreSQL (le service Compose les applique aussi au démarrage) :

```powershell
Push-Location apps\requetes
npm ci
npm run build
$env:REQUESTS_DATABASE_URL = "postgres://requests_user:mozart-requests-local-only@localhost:5432/requetes"
npm run migrate
npm test
Pop-Location
```

Pour le worker Traitement, installez ses dépendances et lancez ses tests
unitaires (Kafka et Contenu sont simulés par les tests) :

```powershell
Push-Location apps\traitement
npm ci
npm test
Pop-Location
```

Le worker consomme `mozart.contenu.imports-demandes` et
`mozart.requetes.soumises` avec commits manuels, réessaie les erreurs
transitoires (2, 4 puis 8 s) et publie les échecs dans `<topic>.dlq`. Les
sources externes autorisées sont configurées dans `SOURCE_CONNECTORS` sous
forme d'objet JSON indexé par `sourceId` (`baseUrl`, `token` optionnel,
`timeoutMs` optionnel) ; aucun texte ni fichier ne transite par Kafka.

La génération audio est désactivée par défaut (`AUDIO_ENABLED=false`) tant
qu'aucune synthèse vocale n'est intégrée : le générateur WAV actuel n'est qu'un
placeholder de câblage et ne doit pas être présenté comme la sortie EF-06.

Les valeurs de `.env.example` sont réservées au développement local. Ne
committez jamais `.env`, de vrais secrets, ni des documents sans autorisation
de partage.

## Travail en équipe

Le découpage proposé est dans [`docs/organisation.md`](docs/organisation.md).
Créez une issue par story, travaillez sur une branche dédiée et ouvrez une PR
vers `main`. Ne poussez pas directement sur `main`. Respectez les contrats
versionnés et les ADR acceptés avant de modifier une API ou un événement.
