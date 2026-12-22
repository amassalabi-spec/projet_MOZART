import { permanentError } from "./errors";
import type { ResultTask } from "./types";

export const TOPICS = {
  imports: "mozart.contenu.imports-demandes",
  requests: "mozart.requetes.soumises",
  statuses: "mozart.requetes.statuts",
} as const;

export const TASKS: readonly ResultTask[] = [
  "summary",
  "audio",
  "translation",
  "reading_sheet",
  "flashcards",
  "concepts",
];

interface EnvelopeBase {
  id: string;
  type: string;
  version: 1 | 2;
  source: string;
  time: string;
  correlationId: string;
}

export interface RequestSubmittedEvent extends EnvelopeBase {
  type: "requete.soumise";
  version: 1;
  source: "requetes";
  data: {
    requestId: string;
    userId: string;
    bookId: string;
    chapterNumber: number;
    task: ResultTask;
    options: Record<string, unknown>;
  };
}

export interface SourceImportRequestedEvent extends EnvelopeBase {
  type: "contenu.import_source_demande";
  version: 2;
  source: "contenu";
  data: {
    importId: string;
    bookId: string;
    sourceId: string;
    sourceWorkId: string;
  };
}

export interface PrivateImportRequestedEvent extends EnvelopeBase {
  type: "contenu.import_prive_demande";
  version: 2;
  source: "contenu";
  data: {
    importId: string;
    bookId: string;
    userId: string;
    contentRef: string;
  };
}

export type ValidatedEvent =
  | RequestSubmittedEvent
  | SourceImportRequestedEvent
  | PrivateImportRequestedEvent;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && expected.every((key) => keys.includes(key));
}

function requireUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw permanentError("INVALID_EVENT", `${field} must be a UUID`);
  }
  return value;
}

function requireString(
  value: unknown,
  field: string,
  maxLength: number,
): string {
  if (
    typeof value !== "string"
    || value.length === 0
    || value.length > maxLength
    || /[\u0000-\u001f]/.test(value)
  ) {
    throw permanentError("INVALID_EVENT", `${field} is invalid`);
  }
  return value;
}

function validateOptions(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw permanentError("INVALID_EVENT", "options must be a JSON object");
  }
  // Un message peut être produit hors de l'API. Ne jamais relayer d'options libres
  // vers le cache partagé, le stockage des résultats ou une lettre morte.
  for (const [key, option] of Object.entries(value)) {
    if (key === "language" && (option === "fr" || option === "en")) continue;
    if (key === "summaryLength" && (option === "short" || option === "medium" || option === "long")) continue;
    if (key === "speed" && typeof option === "number" && option >= 0.5 && option <= 2) continue;
    throw permanentError("INVALID_EVENT", "Unsupported processing option");
  }
  return value;
}

function validateTask(value: unknown): ResultTask {
  if (typeof value !== "string" || !TASKS.includes(value as ResultTask)) {
    throw permanentError("INVALID_EVENT", "task is invalid");
  }
  return value as ResultTask;
}

export function parseEvent(raw: string): ValidatedEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw permanentError("INVALID_EVENT", "Event is not valid JSON");
  }
  if (!isRecord(parsed) || !hasExactKeys(
    parsed,
    ["id", "type", "version", "source", "time", "correlationId", "data"],
  )) {
    throw permanentError("INVALID_EVENT", "Event envelope is invalid");
  }

  requireUuid(parsed.id, "id");
  requireUuid(parsed.correlationId, "correlationId");
  if (typeof parsed.time !== "string" || Number.isNaN(Date.parse(parsed.time))) {
    throw permanentError("INVALID_EVENT", "time must be an ISO date-time");
  }
  if (typeof parsed.type !== "string" || typeof parsed.source !== "string") {
    throw permanentError("INVALID_EVENT", "type and source must be strings");
  }
  if (!isRecord(parsed.data)) {
    throw permanentError("INVALID_EVENT", "data must be a JSON object");
  }

  if (parsed.type === "requete.soumise") {
    if (parsed.version !== 1 || parsed.source !== "requetes") {
      throw permanentError("INVALID_EVENT", "requete.soumise must be v1 from requetes");
    }
    if (!hasExactKeys(
      parsed.data,
      ["requestId", "userId", "bookId", "chapterNumber", "task", "options"],
    )) {
      throw permanentError("INVALID_EVENT", "requete.soumise data is invalid");
    }
    if (!Number.isSafeInteger(parsed.data.chapterNumber) || (parsed.data.chapterNumber as number) < 1) {
      throw permanentError("INVALID_EVENT", "chapterNumber must be a positive integer");
    }
    return {
      id: parsed.id as string,
      type: "requete.soumise",
      version: 1,
      source: "requetes",
      time: parsed.time,
      correlationId: parsed.correlationId as string,
      data: {
        requestId: requireUuid(parsed.data.requestId, "requestId"),
        userId: requireUuid(parsed.data.userId, "userId"),
        bookId: requireUuid(parsed.data.bookId, "bookId"),
        chapterNumber: parsed.data.chapterNumber as number,
        task: validateTask(parsed.data.task),
        options: validateOptions(parsed.data.options),
      },
    };
  }

  if (parsed.type === "contenu.import_source_demande") {
    if (parsed.version !== 2 || parsed.source !== "contenu") {
      throw permanentError("INVALID_EVENT", "contenu.import_source_demande must be v2 from contenu");
    }
    if (!hasExactKeys(parsed.data, ["importId", "bookId", "sourceId", "sourceWorkId"])) {
      throw permanentError("INVALID_EVENT", "contenu.import_source_demande data is invalid");
    }
    return {
      id: parsed.id as string,
      type: "contenu.import_source_demande",
      version: 2,
      source: "contenu",
      time: parsed.time,
      correlationId: parsed.correlationId as string,
      data: {
        importId: requireUuid(parsed.data.importId, "importId"),
        bookId: requireUuid(parsed.data.bookId, "bookId"),
        sourceId: requireString(parsed.data.sourceId, "sourceId", 100),
        sourceWorkId: requireString(parsed.data.sourceWorkId, "sourceWorkId", 200),
      },
    };
  }

  if (parsed.type === "contenu.import_prive_demande") {
    if (parsed.version !== 2 || parsed.source !== "contenu") {
      throw permanentError("INVALID_EVENT", "contenu.import_prive_demande must be v2 from contenu");
    }
    if (!hasExactKeys(parsed.data, ["importId", "bookId", "userId", "contentRef"])) {
      throw permanentError("INVALID_EVENT", "contenu.import_prive_demande data is invalid");
    }
    return {
      id: parsed.id as string,
      type: "contenu.import_prive_demande",
      version: 2,
      source: "contenu",
      time: parsed.time,
      correlationId: parsed.correlationId as string,
      data: {
        importId: requireUuid(parsed.data.importId, "importId"),
        bookId: requireUuid(parsed.data.bookId, "bookId"),
        userId: requireUuid(parsed.data.userId, "userId"),
        contentRef: requireString(parsed.data.contentRef, "contentRef", 500),
      },
    };
  }

  throw permanentError("INVALID_EVENT", "Unsupported event type or version");
}

export function assertTopicMatches(topic: string, event: ValidatedEvent): void {
  if (topic === TOPICS.requests) {
    if (event.type !== "requete.soumise") {
      throw permanentError("INVALID_TOPIC", "Event type does not belong to the requests topic");
    }
    return;
  }
  if (topic === TOPICS.imports) {
    if (
      event.type !== "contenu.import_source_demande"
      && event.type !== "contenu.import_prive_demande"
    ) {
      throw permanentError("INVALID_TOPIC", "Event type does not belong to the imports topic");
    }
    return;
  }
  throw permanentError("INVALID_TOPIC", "Unknown consumer topic");
}

export function eventKey(event: ValidatedEvent): string {
  if (event.type === "requete.soumise") return event.data.requestId;
  return event.data.importId;
}
