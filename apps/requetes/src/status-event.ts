import { HttpException } from "@nestjs/common";
import {
  validateStatusChangeInput,
  type StatusChangeInput,
} from "./request-validation";

export const STATUS_TOPIC = "mozart.requetes.statuts";
export const STATUS_DLQ_TOPIC = `${STATUS_TOPIC}.dlq`;
export const STATUS_CONSUMER_NAME = "requetes-statuts";
export const DEFAULT_STATUS_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 30000];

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

export interface ConsumeStatusEventOptions {
  raw: string | undefined;
  requests: StatusEventRequests;
  publisher: StatusEventPublisher;
  commit: () => Promise<void>;
  isStopping: () => boolean;
  sleep?: (milliseconds: number) => Promise<void>;
  retryDelaysMs?: number[];
  onRetry?: (error: unknown, attempt: number) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function sanitizeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Unknown error";
  return message
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, 500);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Invalid status event";
}

function envelopeFromRaw(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function keyFromRaw(raw: string | undefined): string {
  const parsed = envelopeFromRaw(raw);
  if (
    parsed
    && isRecord(parsed.data)
    && typeof parsed.data.requestId === "string"
    && parsed.data.requestId.length > 0
  ) {
    return parsed.data.requestId;
  }
  return "invalid";
}

function buildDeadLetter(
  raw: string | undefined,
  envelope: Record<string, unknown> | undefined,
  error: InvalidStatusEventError,
  failedAt: Date,
): Record<string, unknown> {
  const base = envelope ?? { original: (raw ?? "").slice(0, 100_000) };
  return {
    ...base,
    failedAt: failedAt.toISOString(),
    consumer: STATUS_CONSUMER_NAME,
    attempts: 1,
    errorCode: error.errorCode,
    errorMessage: sanitizeErrorMessage(error),
  };
}

export function parseStatusEvent(raw: string): ParsedStatusEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new InvalidStatusEventError("Status event is not valid JSON");
  }
  if (!isRecord(parsed)) {
    throw new InvalidStatusEventError("Status event must be a JSON object");
  }
  if (
    parsed.type !== "requete.statut_change"
    || parsed.version !== 1
    || parsed.source !== "traitement"
    || !isRecord(parsed.data)
  ) {
    throw new InvalidStatusEventError("Invalid requete.statut_change envelope");
  }

  let data: StatusChangeInput;
  try {
    data = validateStatusChangeInput(parsed.data);
  } catch (error) {
    throw new InvalidStatusEventError(errorMessage(error));
  }
  return {
    envelope: parsed,
    data,
    key: data.requestId,
  };
}

function isInvalidInputError(error: unknown): boolean {
  return error instanceof HttpException
    && (error.getStatus() === 400 || error.getStatus() === 422);
}

export async function handleStatusEvent(
  raw: string | undefined,
  requests: StatusEventRequests,
  publisher: StatusEventPublisher,
  now: () => Date = () => new Date(),
): Promise<StatusEventResult> {
  let parsed: ParsedStatusEvent;
  try {
    if (raw === undefined) {
      throw new InvalidStatusEventError("Status event is empty");
    }
    parsed = parseStatusEvent(raw);
  } catch (error) {
    if (!(error instanceof InvalidStatusEventError)) throw error;
    await publisher.publish(
      STATUS_DLQ_TOPIC,
      keyFromRaw(raw),
      buildDeadLetter(raw, envelopeFromRaw(raw), error, now()),
    );
    return { outcome: "dead_letter", errorCode: error.errorCode };
  }

  try {
    await requests.applyTaskStatusChange(parsed.data);
    return { outcome: "processed" };
  } catch (error) {
    if (!isInvalidInputError(error)) throw error;
    const invalid = new InvalidStatusEventError(errorMessage(error));
    await publisher.publish(
      STATUS_DLQ_TOPIC,
      parsed.key,
      buildDeadLetter(raw, parsed.envelope, invalid, now()),
    );
    return { outcome: "dead_letter", errorCode: invalid.errorCode };
  }
}

export async function consumeStatusEvent(
  options: ConsumeStatusEventOptions,
): Promise<"processed" | "dead_letter" | "stopped"> {
  const sleep = options.sleep ?? defaultSleep;
  const retryDelays = options.retryDelaysMs ?? DEFAULT_STATUS_RETRY_DELAYS_MS;
  if (retryDelays.length === 0) {
    throw new Error("At least one status retry delay is required");
  }

  let attempt = 0;
  let result: StatusEventResult | undefined;
  while (!options.isStopping()) {
    try {
      result = await handleStatusEvent(
        options.raw,
        options.requests,
        options.publisher,
      );
      break;
    } catch (error) {
      options.onRetry?.(error, attempt);
      await sleep(retryDelays[Math.min(attempt, retryDelays.length - 1)]);
      attempt += 1;
    }
  }
  if (!result) return "stopped";

  while (!options.isStopping()) {
    try {
      await options.commit();
      return result.outcome;
    } catch (error) {
      options.onRetry?.(error, attempt);
      await sleep(retryDelays[Math.min(attempt, retryDelays.length - 1)]);
      attempt += 1;
    }
  }
  return "stopped";
}
