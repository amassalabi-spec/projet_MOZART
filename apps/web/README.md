# MOZART Lecture — Web et BFF

Next.js 16 et TypeScript, Node.js 26. Après `/inscription`, ouvrir `/connexion`. Le garde `RequireAuth` de `/espace` vérifie la session avec `GET /api/v1/auth/moi`. Une session expirée renvoie à la connexion avec un chemin de retour interne. La déconnexion appelle `POST /api/session/deconnexion` et efface le cookie après contrôle de l’origine.

## Démarrer depuis la racine du dépôt

```powershell
Set-Location apps/web
Copy-Item .env.example .env.local
npm install
npm run dev
```

Ouvrir [localhost:3000](http://localhost:3000). Adapter les valeurs de `.env.local` avant le démarrage.

| Variable serveur | Exemple | Utilisation |
| --- | --- | --- |
| WEB_ORIGIN | http://localhost:3000 | Origine exacte du navigateur, sans barre finale. Les POST exigent cet en-tête Origin. |
| GATEWAY_URL | http://localhost:3001 | Origine HTTP de la passerelle, sans /api/v1. Port d’exemple à confirmer avec le lot passerelle. |

En dehors de localhost, servir le site en HTTPS. Le cookie reste Secure en développement. Sans passerelle, la page se charge et la vérification de session signale une indisponibilité.

## Parcours de connexion

```mermaid
sequenceDiagram
    participant N as Navigateur
    participant B as Next.js BFF
    participant G as Passerelle
    N->>B: POST /api/v1/auth/connexion
    B->>G: Identifiants et X-Request-Id
    G-->>B: 200 et jeton
    B-->>N: 200 vide et cookie HttpOnly
    N->>B: GET /api/v1/auth/moi avec cookie
    B->>G: Authorization Bearer et X-Request-Id
    G-->>B: Profil ou Problem Details
    B-->>N: Réponse sans jeton
```

Convention à confirmer avec la passerelle pour la connexion réussie : cookie `__Host-mozart` ou JSON serveur `{"accessToken":"…"}`. Le BFF réémet uniquement un cookie de session `__Host-mozart` avec `Path=/; HttpOnly; Secure; SameSite=Lax`. Il ignore les en-têtes d’identité et d’autorisation fournis par le navigateur. La validation du JWT et de son expiration appartient à la passerelle.

Le gestionnaire `app/api/v1/[...path]/route.ts` délègue à `lib/bff.ts`. La liste des routes suit le [contrat HTTP](../../docs/contracts/api.md). Les appels utilisent un délai de 3 s, porté à 10 s pour les imports. Les redirections sont refusées. Les réponses 202 conservent une Location locale et les médias acceptent Range. Une passerelle indisponible donne 502, un délai dépassé avant réponse donne 504.

## Vérifier depuis apps/web

```powershell
npm test
npm run typecheck
npm run build
npm start
```

Les tests se lancent aussi sans installation avec `node --test`. Ils exercent le BFF avec un serveur HTTP local simulé. Les autres commandes exigent les dépendances npm. Arrêter le serveur de développement avant la compilation.

Pour l’intégration réelle, démarrer la passerelle et Auth, puis vérifier dans les outils réseau du navigateur que la connexion renvoie un corps vide, que le cookie est HttpOnly et que le profil répond 200 avec la session et 401 sans elle. Comparer X-Request-Id côté navigateur et passerelle.
