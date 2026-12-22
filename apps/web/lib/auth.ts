import { ApiError, apiRequest } from "./api.ts";

export type Profile = { id?: string; email?: string; displayName?: string };
export type Mode = "inscription" | "connexion";
type Credentials = { email: string; password: string; displayName?: string };
type Fields = Credentials & { confirmation?: string };
export type Errors = Partial<Record<keyof Fields, string>>;

export function validateAuth(mode: Mode, fields: Fields) {
  const email = fields.email.trim();
  const { password, confirmation } = fields;
  const errors: Errors = {};
  const payload: Credentials = { email, password };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Saisis une adresse courriel valide.";
  if (!password) errors.password = "Saisis ton mot de passe.";
  if (mode === "inscription") {
    if (password && (password.length < 8 || password.length > 256)) {
      errors.password = "Choisis un mot de passe de 8 à 256 caractères.";
    }
    const name = fields.displayName?.trim();
    if (name && name.length > 100) errors.displayName = "Le nom est limité à 100 caractères.";
    if (name) payload.displayName = name;
    if (!confirmation || confirmation !== password) errors.confirmation = "Les mots de passe doivent être identiques.";
  }
  return { payload, errors };
}

export function safeNext(value?: string | null) {
  const fallback = "/espace";
  if (!value?.startsWith("/") || value.startsWith("//") || /[\\\x00-\x1f\x7f]|%(?:0[\da-f]|1[\da-f]|7f|5c|2f)/i.test(value)) {
    return fallback;
  }
  // La normalisation de /.. peut aussi produire un chemin commençant par //.
  const url = new URL(value, "https://lecture.invalid");
  return url.pathname.startsWith("//") ? fallback : url.pathname + url.search + url.hash;
}

export function authMessage(error: unknown) {
  if (!(error instanceof ApiError)) return "Connexion au serveur impossible. Vérifie ton réseau et réessaie.";
  switch (error.status) {
    case 400: return "Données invalides. Vérifie les champs du formulaire.";
    case 401: return "Adresse courriel ou mot de passe incorrect.";
    case 409: return "Cette adresse courriel est déjà utilisée. Connecte-toi avec ton compte.";
    case 502: return "Le service est indisponible. Réessaie dans un instant.";
    case 504: return "Le délai de réponse est dépassé. Réessaie dans un instant.";
    default: return "Impossible de terminer cette opération. Réessaie plus tard.";
  }
}

export type Session =
  | { state: "active"; profile: Profile }
  | { state: "expired"; href: string }
  | { state: "error"; error: unknown };

export async function decideAuthGate(next: string, signal?: AbortSignal): Promise<Session> {
  try {
    const profile = await apiRequest<Profile>("/api/v1/auth/moi", { signal });
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) throw new ApiError(502);
    return { state: "active", profile };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return { state: "expired", href: "/connexion?next=" + encodeURIComponent(safeNext(next)) };
    }
    return { state: "error", error };
  }
}

export function logout() {
  return apiRequest("/api/session/deconnexion", { method: "POST" });
}
