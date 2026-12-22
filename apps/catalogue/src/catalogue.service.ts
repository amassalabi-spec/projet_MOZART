import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { openDatabase } from "./migrate";
import { Sources } from "./sources";

export const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function searchParams(params: Record<string, unknown>) {
  function value(key: string, pattern: RegExp) {
    const raw = params[key] ?? "";
    if (typeof raw !== "string" || !pattern.test(raw)) throw new BadRequestException("Paramètre invalide " + key);
    return raw.trim();
  }
  const page = Number(value("page", /^([1-9]\d{0,6})?$/) || "1");
  const taille = Number(value("taille", /^([1-9]\d?|100)?$/) || "10");
  return {
    page, taille, offset: (page - 1) * taille,
    q: value("q", /^[^\x00-\x1f]{0,200}$/).toLowerCase(),
    langue: value("langue", /^([a-z]{2,3}(-[a-z0-9]{2,8})*)?$/i).toLowerCase(),
    sourceId: value("sourceId", /^[\w-]{0,100}$/),
  };
}

// La projection Kafka ne transporte ni titre ni texte. La jointure avec le
// manifeste actif masque aussi les œuvres retirées ou dont la licence a changé.
const projection = `
  SELECT b.book_id AS "bookId", b.chapter_count AS "chapterCount",
         b.content_version AS "contentVersion", w.*, true AS published
  FROM public_books b
  JOIN jsonb_to_recordset($1::jsonb) AS w(
    "sourceId" text, "sourceWorkId" text, "licenseId" text,
    title text, author text, language text, attribution text)
  ON b.source_id=w."sourceId" AND b.source_work_id=w."sourceWorkId" AND b.license_id=w."licenseId"`;

@Injectable()
export class CatalogueService {
  private readonly db = openDatabase();
  constructor(private readonly sources: Sources) {}

  async onModuleInit() { await this.ready(); }
  async onModuleDestroy() { await this.db.end(); }

  async ready() {
    try { await this.db.query("SELECT book_id FROM public_books LIMIT 0"); }
    catch { throw new ServiceUnavailableException(); }
    return { status: "ok" };
  }

  search(params: Record<string, unknown>) {
    const { q, page, taille, offset, sourceId } = searchParams(params);
    const works = this.sources.works.filter(w => (!sourceId || w.sourceId === sourceId)
      && (w.title + " " + w.author).toLowerCase().includes(q));
    return { items: works.slice(offset, offset + taille), total: works.length, page, taille,
      sources: [...new Set(this.sources.works.map(w => w.sourceId))] };
  }

  async books(params: Record<string, unknown>) {
    const { q, langue, page, taille, offset } = searchParams(params);
    const { rows } = await this.db.query(`
      WITH matches AS (${projection}
        WHERE ($2 = '' OR strpos(lower(w.title || ' ' || w.author), $2) > 0)
          AND ($3 = '' OR lower(w.language) = $3))
      SELECT (SELECT count(*)::int FROM matches) AS total,
             COALESCE((SELECT json_agg(m) FROM (
               SELECT * FROM matches ORDER BY title, "bookId" LIMIT $4 OFFSET $5
             ) m), '[]'::json) AS items`,
      [JSON.stringify(this.sources.works), q, langue, taille, offset]);
    return { ...rows[0], page, taille };
  }

  async book(id: string) {
    if (!uuid.test(id)) throw new NotFoundException();
    const { rows } = await this.db.query(projection + " WHERE b.book_id=$2",
      [JSON.stringify(this.sources.works), id]);
    if (!rows[0]) throw new NotFoundException();
    return rows[0];
  }
}
