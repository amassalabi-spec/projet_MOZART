import { permanentError, transientError } from "./errors";
import type {
  ChapterContent,
  ImportContent,
  ResolveResultInput,
  ResultTask,
  StoreResultInput,
} from "./types";

export interface ContentClientConfig {
  baseUrl: string;
  serviceToken: string;
  timeoutMs: number;
  importTimeoutMs: number;
}

export interface ContentClientContract {
  getChapter(
    bookId: string,
    chapterNumber: number,
    userId: string,
    correlationId: string,
  ): Promise<ChapterContent>;
  resolveResult(
    input: ResolveResultInput,
    correlationId: string,
  ): Promise<{ cacheHit: boolean; resultId?: string }>;
  storeResult(
    requestId: string,
    task: ResultTask,
    input: StoreResultInput,
    correlationId: string,
  ): Promise<{ resultId: string }>;
  startImport(importId: string, correlationId: string): Promise<{ status: string }>;
  getImportContent(importId: string, correlationId: string): Promise<ImportContent>;
  completeImport(
    importId: string,
    body: { title?: string; chapters?: unknown },
    correlationId: string,
  ): Promise<{ status: string }>;
  failImport(
    importId: string,
    errorCode: string,
    correlationId: string,
  ): Promise<{ status: string }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class ContentClient implements ContentClientContract {
  constructor(
    private readonly config: ContentClientConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async getChapter(
    bookId: string,
    chapterNumber: number,
    userId: string,
    correlationId: string,
  ): Promise<ChapterContent> {
    const body = await this.request(
      `/internal/books/${encodeURIComponent(bookId)}/chapters/${chapterNumber}`,
      { method: "GET", correlationId, userId, timeoutMs: this.config.timeoutMs },
    );
    if (
      !isRecord(body)
      || typeof body.bookId !== "string"
      || body.bookId !== bookId
      || typeof body.text !== "string"
      || typeof body.title !== "string"
      || typeof body.chapterNumber !== "number"
    ) {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned an invalid chapter");
    }
    return {
      bookId: body.bookId,
      chapterNumber: body.chapterNumber,
      title: body.title,
      text: body.text,
    };
  }

  async resolveResult(
    input: ResolveResultInput,
    correlationId: string,
  ): Promise<{ cacheHit: boolean; resultId?: string }> {
    const body = await this.request("/internal/results/cache/resolve", {
      method: "POST",
      body: input,
      correlationId,
      timeoutMs: this.config.timeoutMs,
    });
    if (!isRecord(body) || typeof body.cacheHit !== "boolean") {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned an invalid cache resolution");
    }
    if (!body.cacheHit) return { cacheHit: false };
    if (typeof body.resultId !== "string" || !UUID.test(body.resultId)) {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned an invalid result reference");
    }
    return { cacheHit: true, resultId: body.resultId };
  }

  async storeResult(
    requestId: string,
    task: ResultTask,
    input: StoreResultInput,
    correlationId: string,
  ): Promise<{ resultId: string }> {
    const body = await this.request(
      `/internal/results/${encodeURIComponent(requestId)}/${encodeURIComponent(task)}`,
      {
        method: "PUT",
        body: input,
        correlationId,
        timeoutMs: this.config.timeoutMs,
      },
    );
    if (!isRecord(body) || typeof body.resultId !== "string" || !UUID.test(body.resultId)) {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned an invalid stored result");
    }
    return { resultId: body.resultId };
  }

  async startImport(importId: string, correlationId: string): Promise<{ status: string }> {
    const body = await this.request(
      `/internal/imports/${encodeURIComponent(importId)}/start`,
      {
        method: "POST",
        correlationId,
        timeoutMs: this.config.importTimeoutMs,
      },
    );
    if (!isRecord(body) || typeof body.status !== "string") {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned an invalid import status");
    }
    return { status: body.status };
  }

  async getImportContent(importId: string, correlationId: string): Promise<ImportContent> {
    const body = await this.request(
      `/internal/imports/${encodeURIComponent(importId)}/content`,
      {
        method: "GET",
        correlationId,
        timeoutMs: this.config.importTimeoutMs,
      },
    );
    if (
      !isRecord(body)
      || typeof body.importId !== "string"
      || typeof body.userId !== "string"
      || typeof body.fileName !== "string"
      || typeof body.content !== "string"
    ) {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned invalid private import data");
    }
    return {
      importId: body.importId,
      userId: body.userId,
      fileName: body.fileName,
      content: body.content,
    };
  }

  async completeImport(
    importId: string,
    bodyInput: { title?: string; chapters?: unknown },
    correlationId: string,
  ): Promise<{ status: string }> {
    const body = await this.request(
      `/internal/imports/${encodeURIComponent(importId)}/complete`,
      {
        method: "POST",
        body: bodyInput,
        correlationId,
        timeoutMs: this.config.importTimeoutMs,
      },
    );
    if (!isRecord(body) || typeof body.status !== "string") {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned an invalid completion status");
    }
    return { status: body.status };
  }

  async failImport(
    importId: string,
    errorCode: string,
    correlationId: string,
  ): Promise<{ status: string }> {
    const body = await this.request(
      `/internal/imports/${encodeURIComponent(importId)}/fail`,
      {
        method: "POST",
        body: { errorCode },
        correlationId,
        timeoutMs: this.config.importTimeoutMs,
      },
    );
    if (!isRecord(body) || typeof body.status !== "string") {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned an invalid failure status");
    }
    return { status: body.status };
  }

  private async request(
    path: string,
    options: {
      method: "GET" | "POST" | "PUT";
      body?: unknown;
      correlationId: string;
      timeoutMs: number;
      userId?: string;
    },
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      accept: "application/json",
      "x-service-token": this.config.serviceToken,
      "x-request-id": options.correlationId,
    };
    if (options.userId) headers["x-user-id"] = options.userId;
    if (options.body !== undefined) headers["content-type"] = "application/json";

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.baseUrl}${path}`, {
        method: options.method,
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch {
      throw transientError("CONTENT_UNAVAILABLE", "Content service is unavailable");
    }

    if (!response.ok) {
      if (
        response.status === 408
        || response.status === 425
        || response.status === 429
        || response.status >= 500
      ) {
        throw transientError("CONTENT_UNAVAILABLE", "Content service returned a transient error");
      }
      if (response.status === 404) {
        throw permanentError("CONTENT_NOT_FOUND", "Content resource was not found");
      }
      if (response.status === 409) {
        throw permanentError("CONTENT_CONFLICT", "Content rejected a conflicting operation");
      }
      throw permanentError("CONTENT_REJECTED", "Content rejected the operation");
    }

    try {
      return await response.json();
    } catch {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned invalid JSON");
    }
  }
}
