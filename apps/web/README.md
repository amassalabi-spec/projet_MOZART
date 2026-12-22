# MOZART Lecture — Web et BFF

Next.js 16 et TypeScript, Node.js 26. Après `/inscription`, ouvrir `/connexion`. Le garde `RequireAuth` de `/espace` vérifie la session avec `GET /api/v1/auth/moi`. Une session expirée renvoie à la connexion avec un chemin de retour interne. La déconnexion appelle `POST /api/session/deconnexion` et efface le cookie après contrôle de l’origine.

## Démarrer depuis la racine du dépôt

```powershell
Set-Location apps/web
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm ci
npm run dev
```

Ouvrir [localhost:3000](http://localhost:3000). Adapter les valeurs de `.env.local` avant le démarrage.

| Variable serveur | Exemple | Utilisation |
| --- | --- | --- |
| WEB_ORIGIN | http://localhost:3000 | Origine exacte du navigateur, sans barre finale. Les POST exigent cet en-tête Origin. |
| GATEWAY_URL | http://localhost:3001 | Origine HTTP de la passerelle, sans /api/v1. Compose utilise le nom de service `gateway`. |
| AUDIO_ENABLED | true | Affiche la demande audio. Garder la même valeur dans Requêtes et Traitement. |

En dehors de localhost, servir le site en HTTPS. Le cookie reste Secure en développement. Sans passerelle, la page se charge et la vérification de session signale une indisponibilité.

## Parcours de connexion

```mermaid
sequenceDiagram
    participant N as Navigateur
    participant B as Next.js BFF
    participant G as Passerelle
    N->>B: POST /api/v1/auth/connexion
    B->>G: Identifiants et X-Request-Id
    G-->>B: 200 et cookie de session
    B-->>N: 200 vide et cookie HttpOnly
    N->>B: GET /api/v1/auth/moi avec cookie
    B->>G: Authorization Bearer et X-Request-Id
    G-->>B: Profil ou Problem Details
    B-->>N: Réponse sans jeton
```

À la connexion, Auth transmet le cookie `__Host-mozart` via la passerelle. Le BFF réémet ce cookie avec `Path=/; HttpOnly; Secure; SameSite=Lax` et renvoie un corps vide. Il ignore les en-têtes d’identité et d’autorisation fournis par le navigateur. La passerelle valide la signature du JWT et son expiration.

Le gestionnaire `app/api/v1/[...path]/route.ts` délègue à `lib/bff.ts`. La liste des routes suit le [contrat HTTP](../../docs/contracts/api.md). Les appels utilisent un délai de 3 s, porté à 10 s pour les imports. Les redirections sont refusées. Les réponses 202 conservent une Location locale et les médias acceptent Range. Une passerelle indisponible donne 502, un délai dépassé avant réponse donne 504.

## Vérifier depuis apps/web

```powershell
npm test
npm run typecheck
npm run build
```

Les tests se lancent aussi sans installation avec `node --test`. Ils exercent le BFF avec un serveur HTTP local simulé. Les autres commandes exigent les dépendances npm. Arrêter le serveur de développement avant la compilation.

Pour vérifier la version de production, utilisez [la procédure Docker du dépôt](../../README.md#vérifier-lintégration). L’image web embarque la sortie autonome de Next.js et les fichiers statiques. Le test `node e2e/smoke.mjs` se lance à la racine du dépôt et utilise les services réels.
