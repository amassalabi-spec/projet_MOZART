import type { SourceConnectorConfig } from "./config";
import { permanentError, transientError } from "./errors";
import type { SourceChapter, SourceWork } from "./types";

export interface SourceConnector {
  fetchWork(sourceWorkId: string, correlationId: string): Promise<SourceWork>;
}

export interface SourceConnectorProvider {
  get(sourceId: string): SourceConnector | null;
}

const MAX_CHAPTERS = 10_000;
const MAX_CHAPTER_BYTES = 15 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validateSourceWork(value: unknown): SourceWork {
  if (!isRecord(value)) {
    throw permanentError("INVALID_SOURCE_DATA", "Source work must be a JSON object");
  }
  if (typeof value.title !== "string" || value.title.trim().length === 0 || value.title.length > 500) {
    throw permanentError("INVALID_SOURCE_DATA", "Source work title is invalid");
  }
  if (!Array.isArray(value.chapters) || value.chapters.length === 0 || value.chapters.length > MAX_CHAPTERS) {
    throw permanentError("INVALID_SOURCE_DATA", "Source work chapters are invalid");
  }
  const chapters: SourceChapter[] = [];
  for (const [index, rawChapter] of value.chapters.entries()) {
    if (!isRecord(rawChapter)) {
      throw permanentError("INVALID_SOURCE_DATA", "Source chapter is invalid");
    }
    if (
      rawChapter.chapterNumber !== index + 1
      || typeof rawChapter.title !== "string"
      || rawChapter.title.length > 300
      || typeof rawChapter.text !== "string"
      || rawChapter.text.trim().length === 0
      || Buffer.byteLength(rawChapter.text, "utf8") > MAX_CHAPTER_BYTES
    ) {
      throw permanentError("INVALID_SOURCE_DATA", "Source chapter content is invalid");
    }
    chapters.push({
      chapterNumber: rawChapter.chapterNumber,
      title: rawChapter.title,
      text: rawChapter.text,
    });
  }
  return { title: value.title.trim(), chapters };
}

export class HttpSourceConnector implements SourceConnector {
  constructor(
    private readonly sourceId: string,
    private readonly config: SourceConnectorConfig,
    private readonly defaultTimeoutMs: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async fetchWork(sourceWorkId: string, correlationId: string): Promise<SourceWork> {
    const endpoint = `${this.config.baseUrl}/works/${encodeURIComponent(sourceWorkId)}`;
    const headers: Record<string, string> = {
      accept: "application/json",
      "x-request-id": correlationId,
    };
    if (this.config.token) headers.authorization = `Bearer ${this.config.token}`;

    let response: Response;
    try {
      response = await this.fetchImpl(endpoint, {
        headers,
        signal: AbortSignal.timeout(this.config.timeoutMs ?? this.defaultTimeoutMs),
      });
    } catch {
      throw transientError(
        "SOURCE_UNAVAILABLE",
        `Configured source ${this.sourceId} is unavailable`,
      );
    }
    if (response.status === 404) {
      throw permanentError("SOURCE_NOT_FOUND", "Source work was not found");
    }
    if (
      response.status === 408
      || response.status === 425
      || response.status === 429
      || response.status >= 500
    ) {
      throw transientError(
        "SOURCE_UNAVAILABLE",
        `Configured source ${this.sourceId} returned a transient error`,
      );
    }
    if (!response.ok) {
      throw permanentError("SOURCE_REJECTED", "Configured source rejected the work request");
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw permanentError("INVALID_SOURCE_DATA", "Configured source returned invalid JSON");
    }
    return validateSourceWork(body);
  }
}

export class SourceConnectorRegistry implements SourceConnectorProvider {
  private readonly connectors = new Map<string, SourceConnector>();

  constructor(
    configs: Record<string, SourceConnectorConfig>,
    defaultTimeoutMs: number,
    fetchImpl: typeof fetch = fetch,
  ) {
    for (const [sourceId, config] of Object.entries(configs)) {
      this.connectors.set(
        sourceId,
        new HttpSourceConnector(sourceId, config, defaultTimeoutMs, fetchImpl),
      );
    }
  }

  get(sourceId: string): SourceConnector | null {
    return this.connectors.get(sourceId) ?? null;
  }
}
