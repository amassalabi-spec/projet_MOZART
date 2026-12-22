import { ApiError, apiRequestWithMeta } from "./api.ts";
import { catalogueError, chapterNumber, items, label, record, text, validBookId } from "./catalogue.ts";

function identifier(value: unknown) {
  if (typeof value !== "string" || !validBookId(value)) throw new ApiError(400);
  return value;
}

export function sourceQuery(params: Pick<URLSearchParams, "get">) {
  const source = params.get("sourceId");
  return {
    q: text(params.get("q")),
    sourceId: source ? identifier(source) : "",
    page: chapterNumber(params.get("page")) ?? 1,
    taille: Math.min(100, chapterNumber(params.get("taille")) ?? 10),
  };
}

type Query = ReturnType<typeof sourceQuery>;

export function sourceUrls({ q, sourceId, page, taille }: Query) {
  if (sourceId) identifier(sourceId);
  const params = new URLSearchParams({ q, sourceId, page: String(page), taille: String(taille) });
  return { href: `/sources?${params}`, api: `/api/v1/sources/oeuvres?${params}` } as const;
}

export function sourceImport(sourceId: string, sourceWorkId: string) {
  return `/api/v1/sources/${identifier(sourceId)}/oeuvres/${identifier(sourceWorkId)}/imports` as const;
}

export function normalizeWork(value: unknown) {
  const w = record(value);
  const { sourceId, sourceWorkId } = w;
  const title = text(w.title) || text(w.titre);
  const license = label(w.license) || label(w.licence) || text(w.licenseId);
  if (typeof sourceId !== "string" || !validBookId(sourceId)
      || typeof sourceWorkId !== "string" || !validBookId(sourceWorkId)
      || !license || !title || w.authorized === false || w.eligible === false
      || w.importable === false || w.licenseAllowed === false) return null;
  return { id: sourceWorkId, sourceId, sourceWorkId, title, license,
    source: text(w.sourceName) || label(w.source) || sourceId,
    author: text(w.author) || text(w.auteur), language: text(w.language) || text(w.langue),
    attribution: text(w.attribution) || text(record(w.license).attribution) || "Non précisée" };
}

export function sourcePage(value: unknown, query: Query) {
  const data = record(value);
  const works = items(value).map(normalizeWork).filter(w => w !== null);
  const sources = new Map<string, string>();
  for (const work of works) sources.set(work.sourceId, work.source);
  if (Array.isArray(data.sources)) {
    for (const entry of data.sources) {
      const id = typeof entry === "string" ? entry : record(entry).sourceId ?? record(entry).id;
      if (typeof id === "string" && validBookId(id)) sources.set(id, label(entry) || id);
    }
  }
  const page = chapterNumber(data.page) ?? query.page;
  const taille = chapterNumber(data.taille ?? data.pageSize) ?? query.taille;
  const pages = chapterNumber(data.totalPages) ?? Math.max(1, Math.ceil((chapterNumber(data.total) ?? 0) / taille));
  const link = (n: number) => sourceUrls({ ...query, page: n, taille }).href;
  return { works, sources, page, pages, previous: page > 1 ? link(Math.min(page - 1, pages)) : null,
    next: page < pages ? link(page + 1) : null };
}

export function privateBook(value: unknown) {
  const b = record(value);
  const title = text(b.title);
  if (typeof b.bookId !== "string" || !validBookId(b.bookId) || b.bookId === "imports"
      || !title || (b.visibility !== undefined && b.visibility !== "private")) return null;
  return { bookId: b.bookId, title, chapterCount: b.chapterCount === 0 ? 0 : chapterNumber(b.chapterCount),
    contentVersion: text(b.contentVersion), createdAt: text(b.createdAt) };
}

export function privateBooks(value: unknown) {
  return items(value).map(privateBook).filter(b => b !== null);
}

export async function validateFile(file: File) {
  if (!/\.txt$/i.test(file.name)) throw new ApiError(415);
  if (!file.size) throw new ApiError(400, { status: 400, detail: "Le fichier est vide." });
  if (file.size > 10 * 1024 * 1024) throw new ApiError(413);
  const bytes = await file.arrayBuffer();
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ApiError(415);
  }
}

export function trackingPath(location: string | null, importId: unknown) {
  const id = location === null ? importId : /^\/api\/v1\/imports\/([\w-]+)$/.exec(location)?.[1];
  if (typeof id !== "string" || !validBookId(id) || (importId !== undefined && importId !== id)) {
    throw new ApiError(502);
  }
  return `/api/v1/imports/${id}` as const;
}

export type ImportStatus = "pending" | "in_progress" | "completed" | "failed";

export function advance(current: ImportStatus, next: unknown): ImportStatus {
  if (current === "completed" || current === "failed" || next === "pending") return current;
  if (next === "processing") return "in_progress";
  if (next === "in_progress" || next === "completed" || next === "failed") return next;
  throw new ApiError(502);
}

export async function submitImport(input: File | { sourceId: string; sourceWorkId: string }, key: string) {
  let body: FormData | undefined;
  const path = input instanceof File ? "/api/v1/bibliotheque/imports" : sourceImport(input.sourceId, input.sourceWorkId);
  if (input instanceof File) {
    await validateFile(input);
    body = new FormData();
    body.set("file", input);
  }
  const { status, data, location, requestId } = await apiRequestWithMeta(path, {
    method: "POST", headers: { "Idempotency-Key": key }, body,
  });
  if (status !== 202) throw new ApiError(502, undefined, requestId);
  const result = record(data);
  return { path: trackingPath(location, result.importId), status: advance("pending", result.status ?? "pending") };
}

export function libraryError(error: unknown, path: string) {
  const info = catalogueError(error, "catalogue", path);
  const messages: Record<number, string> = {
    400: "Données invalides. Vérifie la recherche ou le fichier.",
    401: "Session absente ou expirée. Connecte-toi pour continuer.",
    404: "Ressource introuvable ou inaccessible à ce compte.",
    409: "Conflit d’import. Vérifie si cette œuvre a déjà été importée.",
    413: "Le fichier dépasse la limite de 10 MiB.",
    415: "Format non pris en charge. Choisis un fichier .txt encodé en UTF-8.",
    502: "Service indisponible ou réponse invalide. Réessaie dans un instant.",
    504: "Le délai de réponse est dépassé. Réessaie dans un instant.",
  };
  if (error instanceof ApiError) {
    info.message = messages[error.status] ?? info.message;
    if (error.status === 401 || error.status === 404) info.detail = "";
  }
  return info;
}
