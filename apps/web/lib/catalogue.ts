import { ApiError } from "./api.ts";
import { safeNext } from "./auth.ts";

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function chapterNumber(value: unknown) {
  if (typeof value !== "number" && !/^[1-9]\d*$/.test(text(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function parseQuery(params: Pick<URLSearchParams, "get">) {
  const langue = text(params.get("langue"));
  return {
    q: text(params.get("q")),
    langue: /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(langue) ? langue : "",
    page: chapterNumber(params.get("page")) ?? 1,
    taille: Math.min(100, chapterNumber(params.get("taille")) ?? 10),
  };
}

type Query = ReturnType<typeof parseQuery>;

export function catalogueUrls({ q, langue, page, taille }: Query) {
  const search = new URLSearchParams({ q, langue, page: String(page), taille: String(taille) });
  return { href: `/catalogue?${search}`, api: `/api/v1/livres?${search}` } as const;
}

export function validBookId(id: string) {
  return /^[\w-]+$/.test(id);
}

export function label(value: unknown) {
  const obj = record(value);
  return text(value) || text(obj.name) || text(obj.label) || text(obj.id);
}

export function normalizeBook(value: unknown) {
  const b = record(value);
  // La projection publique peut omettre le statut. Tout signal contraire l’emporte.
  if (b.visibility !== undefined && text(b.visibility).toLowerCase() !== "public") return null;
  if (b.published !== undefined && b.published !== true) return null;
  for (const status of [b.status, b.statut, b.publicationStatus]) {
    if (status !== undefined && text(status).toLowerCase() !== "published") return null;
  }
  const id = text(b.bookId) || text(b.id);
  const title = text(b.title) || text(b.titre);
  const source = label(b.source) || text(b.sourceId);
  const license = label(b.licence) || label(b.license) || text(b.licenseId);
  if (!validBookId(id) || !title || !source || !license) return null;
  return { id, title, source, license, author: text(b.author) || text(b.auteur),
    language: text(b.language) || text(b.langue), attribution: text(b.attribution) };
}

export type Book = NonNullable<ReturnType<typeof normalizeBook>>;

export function items(value: unknown): unknown[] {
  const list = Array.isArray(value) ? value : record(value).items;
  if (!Array.isArray(list)) throw new ApiError(502);
  return list;
}

export function normalizePage(value: unknown, query: Query) {
  const data = record(value);
  const books = items(value).map(normalizeBook).filter(book => book !== null);
  const page = chapterNumber(data.page) ?? query.page;
  const taille = chapterNumber(data.taille ?? data.pageSize) ?? query.taille;
  const total = data.total === 0 ? 0 : chapterNumber(data.total) ?? books.length;
  const pages = chapterNumber(data.totalPages) ?? Math.max(1, Math.ceil(total / taille));
  const link = (n: number) => catalogueUrls({ ...query, page: n, taille }).href;
  return { books, page, pages, previous: page > 1 ? link(Math.min(page - 1, pages)) : null,
    next: page < pages ? link(page + 1) : null };
}

export function normalizeChapters(value: unknown) {
  const chapters = new Map<number, string>();
  for (const item of items(value)) {
    const chapter = record(item);
    const n = chapterNumber(chapter.chapterNumber);
    if (n) chapters.set(n, text(chapter.title) || `Chapitre ${n}`);
  }
  return Array.from(chapters, ([number, title]) => ({ number, title })).sort((a, b) => a.number - b.number);
}

export function chapterNavigation(chapters: ReturnType<typeof normalizeChapters>, current: number) {
  return {
    previous: chapters.findLast(c => c.number < current)?.number,
    next: chapters.find(c => c.number > current)?.number,
  };
}

export function normalizeChapter(value: unknown, id: string, number: number) {
  const chapter = record(value);
  if (chapter.bookId !== id || chapterNumber(chapter.chapterNumber) !== number || typeof chapter.text !== "string") {
    throw new ApiError(502);
  }
  return { title: text(chapter.title) || `Chapitre ${number}`, text: chapter.text };
}

export type View = "catalogue" | "book" | "chapter";

export function catalogueError(error: unknown, view: View, path: string) {
  const api = error instanceof ApiError ? error : undefined;
  const messages: Record<number, string> = {
    400: "Paramètres invalides. Vérifie ta recherche ou l’adresse.",
    401: "Connecte-toi pour accéder à cette lecture.",
    404: view === "chapter" ? "Chapitre introuvable" : "Œuvre introuvable ou non publiée",
    502: "Le service est indisponible. Réessaie dans un instant.",
    504: "Le délai de réponse est dépassé. Réessaie dans un instant.",
  };
  return {
    message: api ? messages[api.status] ?? "Erreur du serveur. Réessaie plus tard."
      : "Connexion au serveur impossible. Vérifie ton réseau.",
    detail: text(api?.problem?.detail) || text(api?.problem?.title),
    requestId: text(api?.requestId),
    login: api?.status === 401 ? "/connexion?next=" + encodeURIComponent(safeNext(path)) : null,
  };
}
