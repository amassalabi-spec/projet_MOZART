import { ApiError, apiRequestWithMeta } from "./api.ts";
import { catalogueError, chapterNumber, items, record, text, validBookId } from "./catalogue.ts";

export const outputNames = { summary: "Résumé", audio: "Audio" };
export const statusNames = {
  pending: "En attente", in_progress: "En cours", completed: "Terminé",
  partial: "Résultat partiel", failed: "Échec",
};
export type Output = keyof typeof outputNames;
type Status = keyof typeof statusNames;
type Task = { type: Output; status: Exclude<Status, "partial">; resultId?: string; errorCode?: string };
export type RequestView = {
  requestId: string; bookId: string; chapterNumber: number; status: Status;
  outputs: Task[]; options: Record<string, unknown>; createdAt: string; updatedAt: string;
};

function identifier(value: unknown): value is string {
  return typeof value === "string" && validBookId(value);
}

export function buildPayload(bookId: string, number: number, outputs: Output[], language: string, length: string) {
  if (!identifier(bookId) || !Number.isSafeInteger(number) || number < 1
      || !outputs.length || outputs.some(type => !Object.hasOwn(outputNames, type))
      || !["fr", "en"].includes(language) || !["short", "medium", "long"].includes(length)) {
    throw new ApiError(400);
  }
  return { bookId, chapterNumber: number, outputs: [...new Set(outputs)].sort(),
    options: outputs.includes("summary") ? { language, summaryLength: length } : { language } };
}

export type Intent = { body: string; key: string };

export function prepareIntent(payload: ReturnType<typeof buildPayload>, previous?: Intent): Intent {
  // Le constructeur fixe l’ordre des champs et des sorties avant la sérialisation.
  const body = JSON.stringify(payload);
  return previous?.body === body ? previous : { body, key: crypto.randomUUID() };
}

export function trackingId(location: string | null, data: unknown) {
  const bodyId = record(data).requestId;
  const id = location === null ? bodyId : /^\/api\/v1\/requetes\/([\w-]+)$/.exec(location)?.[1];
  if (!identifier(id) || (bodyId !== undefined && bodyId !== id)) throw new ApiError(502);
  return id;
}

export async function submitRequest({ key, body }: Intent) {
  const response = await apiRequestWithMeta("/api/v1/requetes", {
    method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
  });
  if (response.status !== 202) throw new ApiError(502, undefined, response.requestId);
  return trackingId(response.location, response.data);
}

function statusOf(value: unknown) {
  if (typeof value !== "string" || !Object.hasOwn(statusNames, value)) throw new ApiError(502);
  return value as Status;
}

export function normalizeRequest(value: unknown, expectedId?: string): RequestView {
  const data = record(value);
  const { requestId, bookId, outputs } = data;
  const number = chapterNumber(data.chapterNumber);
  if (!identifier(requestId) || (expectedId !== undefined && requestId !== expectedId)
      || !identifier(bookId) || !number || !Array.isArray(outputs) || !outputs.length) throw new ApiError(502);
  const seen = new Set<Output>();
  const tasks = outputs.map((entry): Task => {
    const { type, resultId, errorCode, status } = record(entry);
    const state = statusOf(status);
    if ((type !== "summary" && type !== "audio") || seen.has(type) || state === "partial"
        || (resultId != null && !identifier(resultId))) throw new ApiError(502);
    seen.add(type);
    return { type, status: state, resultId: resultId ?? undefined, errorCode: text(errorCode) || undefined };
  });
  return { requestId, bookId, chapterNumber: number, status: statusOf(data.status), outputs: tasks,
    options: record(data.options), createdAt: text(data.createdAt), updatedAt: text(data.updatedAt) };
}

export function normalizeHistory(value: unknown) {
  return items(value).map(item => normalizeRequest(item));
}

export function terminal(status: Status) {
  return status !== "pending" && status !== "in_progress";
}

function keepStatus(old: Status, next: Status) {
  return terminal(old) || (old === "in_progress" && next === "pending");
}

export function mergeRequest(old: RequestView | undefined, next: RequestView): RequestView {
  if (!old || old.requestId !== next.requestId) return next;
  const outputs = new Map(old.outputs.map(task => [task.type, task]));
  for (const task of next.outputs) {
    const prior = outputs.get(task.type);
    if (!prior || !keepStatus(prior.status, task.status)) outputs.set(task.type, task);
    else if (prior.status === task.status) {
      outputs.set(task.type, { ...prior, resultId: prior.resultId ?? task.resultId,
        errorCode: prior.errorCode ?? task.errorCode });
    }
  }
  return { ...(keepStatus(old.status, next.status) ? old : next), outputs: [...outputs.values()] };
}

export function summaryText(value: unknown) {
  const summary = text(record(value).text);
  if (!summary) throw new ApiError(502);
  return summary;
}

export function audioSource(value: unknown) {
  const { mediaUrl, mediaId } = record(value);
  const id = mediaUrl === undefined ? mediaId
    : typeof mediaUrl === "string" && /^\/api\/v1\/medias\/([\w-]+)$/.exec(mediaUrl)?.[1];
  if (!identifier(id) || (mediaId !== undefined && mediaId !== id)) throw new ApiError(502);
  return "/api/v1/medias/" + id;
}

export function requestError(error: unknown, path: string, missing = "Demande introuvable") {
  const info = catalogueError(error, "catalogue", path);
  const messages: Record<number, string> = {
    400: "Vérifie le chapitre et les options de ta demande.",
    401: "Connecte-toi pour accéder à tes demandes.",
    404: missing,
    409: "Cette clé d’envoi correspond déjà à une autre demande. Modifie tes choix avant de réessayer.",
    416: "Cette portion de l’enregistrement est indisponible. Relance la lecture.",
    502: "Service indisponible ou réponse invalide. Réessaie dans un instant.",
    504: "Le délai de réponse est dépassé. Réessaie dans un instant.",
  };
  if (error instanceof ApiError) {
    info.message = messages[error.status] ?? info.message;
    if (error.status === 401 || error.status === 404) info.detail = "";
  }
  return info;
}
