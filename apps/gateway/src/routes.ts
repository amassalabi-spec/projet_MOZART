import type { origins } from "./token-verifier";

type Target = keyof ReturnType<typeof origins>;
type Route = [string, RegExp, Target, "public" | "optional" | "private"];

const routes: Route[] = [
  ["POST", /^auth\/(inscription|connexion)$/, "auth", "public"],
  ["GET", /^auth\/moi$/, "auth", "private"],
  ["GET", /^livres\/[\w-]+\/chapitres(\/\d+)?$/, "contenu", "optional"],
  ["GET", /^livres(\/[\w-]+)?$/, "catalogue", "public"],
  ["GET", /^sources\/oeuvres$/, "catalogue", "public"],
  ["POST", /^sources\/[\w-]+\/oeuvres\/[\w-]+\/imports$/, "contenu", "private"],
  ["POST", /^bibliotheque\/imports$/, "contenu", "private"],
  ["GET", /^bibliotheque(\/(?!imports$)[\w-]+)?$/, "contenu", "private"],
  ["GET", /^(imports|resultats|medias)\/[\w-]+$/, "contenu", "private"],
  ["POST", /^requetes$/, "requetes", "private"],
  ["GET", /^requetes(\/[\w-]+)?$/, "requetes", "private"],
];

export function routeFor(method: string, pathname: string) {
  if (!pathname.startsWith("/api/v1/")) return;
  const path = pathname.slice(8);
  const match = routes.find(([verb, regex]) => verb === method && regex.test(path));
  if (match) return { target: match[2], access: match[3] };
}
