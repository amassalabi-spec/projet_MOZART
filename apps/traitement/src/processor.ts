import { randomUUID } from "node:crypto";
import type { ProcessorConfig } from "./config";
import type { ContentClientContract } from "./content.client";
import {
  type ProcessingError,
  permanentError,
  sanitizeErrorMessage,
  toProcessingError,
} from "./errors";
import {
  assertTopicMatches,
  eventKey,
  parseEvent,
  TOPICS,
  type PrivateImportRequestedEvent,
  type RequestSubmittedEvent,
  type SourceImportRequestedEvent,
  type ValidatedEvent,
} from "./event-validation";
import type { EventPublisher } from "./publisher";
import {
  type SourceConnectorProvider,
  validateSourceWork,
} from "./source-connectors";
import { generateSummary } from "./summary";
import type { StoreResultInput } from "./types";
import { generateWav } from "./wav";

export interface ProcessOutcome {
  outcome: "processed" | "dead_letter";
  attempts: number;
  errorCode?: string;
}

export interface ProcessorDependencies {
  content: ContentClientContract;
  publisher: EventPublisher;
  sources: SourceConnectorProvider;
  config: ProcessorConfig;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => Date;
  uuid?: () => string;
}

const defaultSleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export class MessageProcessor {
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly now: () => Date;
  private readonly uuid: () => string;

  constructor(private readonly deps: ProcessorDependencies) {
    this.sleep = deps.sleep ?? defaultSleep;
    this.now = deps.now ?? (() => new Date());
    this.uuid = deps.uuid ?? randomUUID;
  }

  async process(raw: string, topic: string): Promise<ProcessOutcome> {
    let event: ValidatedEvent | null = null;
    try {
      event = parseEvent(raw);
      assertTopicMatches(topic, event);
    } catch (error) {
      const processingError = toProcessingError(error);
      await this.publishDeadLetter(topic, event, raw, processingError, 1);
      return {
        outcome: "dead_letter",
        attempts: 1,
        errorCode: processingError.errorCode,
      };
    }

    let attempts = 0;
    while (true) {
      attempts += 1;
      try {
        await this.processEvent(event);
        return { outcome: "processed", attempts };
      } catch (error) {
        const processingError = toProcessingError(error);
        if (!processingError.transient || attempts > this.deps.config.retryDelaysMs.length) {
          await this.publishDeadLetter(topic, event, raw, processingError, attempts);
          await this.applyFailureSideEffect(event, processingError);
          return {
            outcome: "dead_letter",
            attempts,
            errorCode: processingError.errorCode,
          };
        }
        await this.sleep(this.deps.config.retryDelaysMs[attempts - 1]);
      }
    }
  }

  private async processEvent(event: ValidatedEvent): Promise<void> {
    if (event.type === "requete.soumise") {
      await this.processRequest(event);
      return;
    }
    if (event.type === "contenu.import_source_demande") {
      await this.processSourceImport(event);
      return;
    }
    await this.processPrivateImport(event);
  }

  private async processRequest(event: RequestSubmittedEvent): Promise<void> {
    const { data } = event;
    if (data.task !== "summary" && data.task !== "audio") {
      throw permanentError("UNSUPPORTED_TASK", "This task is not enabled in the MVP worker");
    }
    if (data.task === "audio" && !this.deps.config.audioEnabled) {
      throw permanentError("AUDIO_DISABLED", "Audio processing is disabled");
    }

    await this.publishStatus(event, "in_progress");
    const resolved = await this.deps.content.resolveResult(
      {
        requestId: data.requestId,
        userId: data.userId,
        bookId: data.bookId,
        chapterNumber: data.chapterNumber,
        task: data.task,
        options: data.options,
        processorVersion: this.deps.config.processorVersion,
      },
      event.correlationId,
    );
    if (resolved.cacheHit) {
      if (!resolved.resultId) {
        throw permanentError("INVALID_CONTENT_RESPONSE", "Content omitted the cached result reference");
      }
      await this.publishStatus(event, "completed", resolved.resultId);
      return;
    }

    const chapter = await this.deps.content.getChapter(
      data.bookId,
      data.chapterNumber,
      data.userId,
      event.correlationId,
    );
    if (chapter.chapterNumber !== data.chapterNumber) {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned an unexpected chapter");
    }

    let payload: StoreResultInput;
    if (data.task === "summary") {
      let text: string;
      try {
        text = generateSummary(chapter.text, data.options);
      } catch {
        throw permanentError("EMPTY_CHAPTER", "The chapter cannot be summarized");
      }
      payload = {
        userId: data.userId,
        bookId: data.bookId,
        chapterNumber: data.chapterNumber,
        kind: "summary",
        options: data.options,
        processorVersion: this.deps.config.processorVersion,
        text,
      };
    } else {
      let audioBase64: string;
      try {
        audioBase64 = generateWav(chapter.text, data.options).toString("base64");
      } catch {
        throw permanentError("AUDIO_GENERATION_FAILED", "The chapter audio could not be generated");
      }
      payload = {
        userId: data.userId,
        bookId: data.bookId,
        chapterNumber: data.chapterNumber,
        kind: "audio",
        options: data.options,
        processorVersion: this.deps.config.processorVersion,
        audioBase64,
        mimeType: "audio/wav",
      };
    }

    const stored = await this.deps.content.storeResult(
      data.requestId,
      data.task,
      payload,
      event.correlationId,
    );
    await this.publishStatus(event, "completed", stored.resultId);
  }

  private async processSourceImport(event: SourceImportRequestedEvent): Promise<void> {
    const { data } = event;
    if (await this.startImportIfNeeded(data.importId, event.correlationId)) return;
    const connector = this.deps.sources.get(data.sourceId);
    if (!connector) {
      throw permanentError("SOURCE_NOT_CONFIGURED", "No configured connector matches the source");
    }
    const work = validateSourceWork(await connector.fetchWork(data.sourceWorkId, event.correlationId));
    const completed = await this.deps.content.completeImport(
      data.importId,
      { title: work.title, chapters: work.chapters },
      event.correlationId,
    );
    if (completed.status !== "completed") {
      throw permanentError("INVALID_IMPORT_STATUS", "Content did not complete the import");
    }
  }

  private async processPrivateImport(event: PrivateImportRequestedEvent): Promise<void> {
    const { data } = event;
    if (await this.startImportIfNeeded(data.importId, event.correlationId)) return;
    const imported = await this.deps.content.getImportContent(data.importId, event.correlationId);
    if (imported.importId !== data.importId) {
      throw permanentError("INVALID_CONTENT_RESPONSE", "Content returned an unexpected import");
    }
    if (imported.userId !== data.userId) {
      throw permanentError("IMPORT_OWNER_MISMATCH", "Import content belongs to another owner");
    }
    if (imported.content.trim().length === 0) {
      throw permanentError("EMPTY_PRIVATE_CONTENT", "Private import content is empty");
    }
    const completed = await this.deps.content.completeImport(
      data.importId,
      {},
      event.correlationId,
    );
    if (completed.status !== "completed") {
      throw permanentError("INVALID_IMPORT_STATUS", "Content did not complete the import");
    }
  }

  private async startImportIfNeeded(importId: string, correlationId: string): Promise<boolean> {
    const started = await this.deps.content.startImport(importId, correlationId);
    if (started.status === "completed") return true;
    if (started.status === "failed") {
      throw permanentError("IMPORT_ALREADY_FAILED", "The import is already in a failed terminal state");
    }
    if (started.status !== "processing") {
      throw permanentError("INVALID_IMPORT_STATUS", "Content returned an invalid import state");
    }
    return false;
  }

  private async publishStatus(
    event: RequestSubmittedEvent,
    status: "in_progress" | "completed" | "failed",
    resultId?: string,
    errorCode?: string,
  ): Promise<void> {
    const data: Record<string, unknown> = {
      requestId: event.data.requestId,
      task: event.data.task,
      status,
    };
    if (resultId) data.resultId = resultId;
    if (errorCode) data.errorCode = errorCode;
    await this.deps.publisher.publish(TOPICS.statuses, event.data.requestId, {
      id: this.uuid(),
      type: "requete.statut_change",
      version: 1,
      source: "traitement",
      time: this.now().toISOString(),
      correlationId: event.correlationId,
      data,
    });
  }

  private async publishDeadLetter(
    topic: string,
    event: ValidatedEvent | null,
    raw: string,
    error: ProcessingError,
    attempts: number,
  ): Promise<void> {
    const metadata = {
      failedAt: this.now().toISOString(),
      consumer: "traitement",
      attempts,
      errorCode: error.errorCode,
      errorMessage: sanitizeErrorMessage(error.message),
    };
    const envelope = event
      ? { ...event, ...metadata }
      : { ...metadata, original: raw.slice(0, 100_000) };
    const key = event ? eventKey(event) : "invalid";
    await this.deps.publisher.publish(`${topic}.dlq`, key, envelope);
  }

  private async applyFailureSideEffect(
    event: ValidatedEvent,
    error: ProcessingError,
  ): Promise<void> {
    if (event.type === "requete.soumise") {
      await this.publishStatus(event, "failed", undefined, normalizeErrorCode(error.errorCode));
      return;
    }
    await this.deps.content.failImport(
      event.data.importId,
      normalizeErrorCode(error.errorCode),
      event.correlationId,
    );
  }
}

function normalizeErrorCode(code: string): string {
  const normalized = code.toUpperCase().replace(/[^A-Z0-9_]/g, "_").slice(0, 80);
  return normalized || "PROCESSING_FAILED";
}
