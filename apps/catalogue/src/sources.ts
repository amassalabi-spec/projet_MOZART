import { Injectable } from "@nestjs/common";
import { readFileSync } from "node:fs";

export interface Work {
  sourceId: string;
  sourceWorkId: string;
  title: string;
  author: string;
  language: string;
  licenseId: string;
  attribution: string;
  publishable: boolean;
  processable: boolean;
  shareable: boolean;
}

const licenses = new Set(["CC0-1.0", "PDM-1.0", "CC-BY-4.0", "CC-BY-SA-4.0"]);
const validId = (id: unknown) => typeof id === "string" && /^[\w-]{1,100}$/.test(id);

export function approvedWorks(manifest: unknown, allowed: string[]): Work[] {
  if (!Array.isArray(manifest)) throw new Error("Expected a JSON array of works");
  const seen = new Set<string>();
  const works: Work[] = [];
  for (const work of manifest) {
    if (!work || !allowed.includes(work.sourceId) || !licenses.has(work.licenseId)
        || work.publishable !== true || work.processable !== true) continue;
    const { sourceId, sourceWorkId, title, author, language, licenseId, attribution } = work;
    const key = sourceId + "/" + sourceWorkId;
    if (!validId(sourceId) || !validId(sourceWorkId) || seen.has(key)
      || ![title, author, language, attribution].every(v => typeof v === "string" && v.trim())
      || title.length > 500 || attribution.length > 1000 || !/^[a-z]{2,3}(-[\w-]+)?$/i.test(language)) {
      throw new Error("Invalid or duplicate configured work");
    }
    seen.add(key);
    works.push({ sourceId, sourceWorkId, title, author, language, licenseId, attribution,
      publishable: true, processable: true, shareable: work.shareable === true });
  }
  return works;
}

@Injectable()
export class Sources {
  readonly works: Work[];

  constructor() {
    const path = process.env.CATALOG_MANIFEST;
    this.works = approvedWorks(path ? JSON.parse(readFileSync(path, "utf8")) : [],
      (process.env.ALLOWED_SOURCE_IDS ?? "").split(",").map(v => v.trim()).filter(Boolean));
  }

  find(source: string, work: string) {
    return this.works.find(w => w.sourceId === source && w.sourceWorkId === work);
  }
}
