import { HttpException } from "@nestjs/common";
import { isValidUuid } from "./identity.guards";
import {
  validateStatusChangeInput,
  type StatusChangeInput,
} from "./request-validation";

export const STATUS_TOPIC = "mozart.requetes.statuts";
export const STATUS_DLQ_TOPIC = `${STATUS_TOPIC}.dlq`;
export const STATUS_CONSUMER_NAME = "requetes-statuts";
export const DEFAULT_STATUS_RETRY_DELAYS_MS = [2000, 4000, 8000];

export class InvalidStatusEventError extends Error {
  readonly errorCode = "INVALID_STATUS_EVENT";

  constructor(message: string) {
    super(message);
    this.name = "InvalidStatusEventError";
  }
}

export interface ParsedStatusEvent {
  envelope: Record<string, unknown>;
  data: StatusChangeInput;
  key: string;
}

export interface StatusEventRequests {
  applyTaskStatusChange(input: unknown): Promise<unknown>;
}

export interface StatusEventPublisher {
  publish(topic: string, key: string, value: Record<string, unknown>): Promise<void>;
}

export interface StatusEventResult {
  outcome: "processed" | "dead_letter";
  errorCode?: string;
}

interface StatusProcessingOptions {
  raw: string | undefined;
  key?: string;
  requests: StatusEventRequests;
  publisher: StatusEventPublisher;
  isStopping: () => boolean;
  sleep?: (milliseconds: number) => Promise<void>;
  retryDelaysMs?: number[];
  onRetry?: (error: unknown, attempt: number) => void;
}

export interface ConsumeStatusEventOptions extends StatusProcessingOptions {
  commit: () => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const uuid = (value: unknown): value is string => typeof value === "string" && isValidUuid(value);

function validTime(value: unknown): boolean {
  if (typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    || !Number.isFinite(Date.parse(value))) return false;
  const day = value.slice(0, 10);
  return new Date(day).toISOString().slice(0, 10) === day;
}

function decode(raw?: string): Record<string, unknown> | undefined {
  if (!raw) return;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) return parsed;
  } catch {
    // Ne pas inclure le JSON brut dans le journal ni dans la lettre morte.
  }
}

export function parseStatusEvent(raw: string, key?: string): ParsedStatusEvent {
  const event = decode(raw);
  if (!event || Object.keys(event).length !== 7 || !uuid(event.id) || !uuid(event.correlationId)
    || !validTime(event.time) || event.type !== "requete.statut_change" || event.version !== 1
    || event.source !== "traitement" || !isRecord(event.data)) {
    throw new InvalidStatusEventError("Invalid requete.statut_change envelope");
  }
  const input = event.data;
  if ((key !== undefined && key !== input.requestId)
    || Object.keys(input).some(field => !["requestId", "task", "status", "resultId", "errorCode"].includes(field))
    || ("resultId" in input && !uuid(input.resultId))
    || ("errorCode" in input && (typeof input.errorCode !== "string" || !/^[A-Z0-9_]{1,80}$/.test(input.errorCode)))) {
    throw new InvalidStatusEventError("Invalid status fields or Kafka key");
  }
  try {
    const data = validateStatusChangeInput(input);
    return { envelope: event, data, key: data.requestId };
  } catch {
    throw new InvalidStatusEventError("Invalid status payload");
  }
}

function permanent(error: unknown): boolean {
  if (error instanceof HttpException) {
    const status = error.getStatus();
    return status >= 400 && status < 500 && status !== 408 && status !== 429;
  }
  return isRecord(error) && typeof error.code === "string" && /^(22|23|42)/.test(error.code);
}

const stopped = Symbol("stopped");

// Chaque opération a son propre budget. Une panne de la DLQ ou du commit
// laisse l'offset intact pour redélivrance, sans rejouer ici l'écriture SQL.
async function retry(
  options: StatusProcessingOptions,
  operation: () => Promise<unknown>,
  isPermanent: (error: unknown) => boolean = () => false,
): Promise<void> {
  const delays = options.retryDelaysMs ?? DEFAULT_STATUS_RETRY_DELAYS_MS;
  for (let attempt = 0; !options.isStopping(); attempt++) {
    try {
      await operation();
      return;
    } catch (error) {
      if (isPermanent(error) || attempt >= delays.length) throw error;
      options.onRetry?.(error, attempt);
      await (options.sleep ?? defaultSleep)(delays[attempt]);
    }
  }
  throw stopped;
}

async function processStatus(options: StatusProcessingOptions, now: () => Date): Promise<StatusEventResult> {
  let parsed: ParsedStatusEvent | undefined;
  let attempts = 0;
  let errorCode: string;
  try {
    parsed = parseStatusEvent(options.raw ?? "", options.key);
    const data = parsed.data;
    await retry(options, () => {
      attempts++;
      return options.requests.applyTaskStatusChange(data);
    }, permanent);
    return { outcome: "processed" };
  } catch (error) {
    if (error === stopped) throw error;
    if (!parsed && !(error instanceof InvalidStatusEventError)) throw error;
    errorCode = !parsed || permanent(error) ? "INVALID_STATUS_EVENT" : "STATUS_UPDATE_FAILED";
  }

  const decoded = parsed?.envelope ?? decode(options.raw);
  const id = isRecord(decoded?.data) ? decoded.data.requestId : undefined;
  const key = parsed?.key ?? (uuid(id) ? id : "invalid");
  const safeMetadata = {
    ...(uuid(decoded?.id) ? { id: decoded.id } : {}),
    ...(decoded?.type === "requete.statut_change" ? { type: decoded.type } : {}),
  };
  const letter = {
    ...(parsed?.envelope ?? safeMetadata),
    failedAt: now().toISOString(),
    consumer: STATUS_CONSUMER_NAME,
    attempts: attempts || 1,
    errorCode,
    errorMessage: errorCode === "INVALID_STATUS_EVENT" ? "Invalid status event" : "Status update failed",
  };
  await retry(options, () => options.publisher.publish(STATUS_DLQ_TOPIC, key, letter));
  return { outcome: "dead_letter", errorCode };
}

export async function handleStatusEvent(
  raw: string | undefined,
  requests: StatusEventRequests,
  publisher: StatusEventPublisher,
  now: () => Date = () => new Date(),
): Promise<StatusEventResult> {
  return processStatus({ raw, requests, publisher, isStopping: () => false }, now);
}

export async function consumeStatusEvent(
  options: ConsumeStatusEventOptions,
): Promise<"processed" | "dead_letter" | "stopped"> {
  try {
    const result = await processStatus(options, () => new Date());
    await retry(options, options.commit);
    return result.outcome;
  } catch (error) {
    if (error === stopped) return "stopped";
    throw error;
  }
}
