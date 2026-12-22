import {
  BadRequestException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { createHash } from "node:crypto";

export const TASK_TYPES = [
  "summary",
  "audio",
  "translation",
  "reading_sheet",
  "flashcards",
  "concepts",
] as const;

export type TaskType = (typeof TASK_TYPES)[number];
export type TaskStatus = "pending" | "in_progress" | "completed" | "failed";
export type RequestStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "partial"
  | "failed";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

export interface CreateRequestInput {
  bookId: string;
  chapterNumber: number;
  outputs: TaskType[];
  options: Record<string, unknown>;
}

export interface StatusChangeInput {
  requestId: string;
  task: TaskType;
  status: "in_progress" | "completed" | "failed";
  resultId?: string;
  errorCode?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// Seules les options de génération peuvent être publiées dans Kafka.
export function normalizeOptions(input: unknown): Record<string, unknown> {
  if (input === undefined) return {};
  if (!isPlainRecord(input)) throw new BadRequestException("options must be a JSON object");
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if ((key === "language" && (value === "fr" || value === "en"))
      || (key === "summaryLength" && (value === "short" || value === "medium" || value === "long"))
      || (key === "speed" && typeof value === "number" && value >= 0.5 && value <= 2)) {
      result[key] = value;
    } else {
      throw new BadRequestException("Unsupported processing option");
    }
  }
  return result;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
  return `{${entries.join(",")}}`;
}

export function validateCreateRequest(body: unknown): CreateRequestInput {
  if (!isPlainRecord(body)) {
    throw new BadRequestException("Request body must be a JSON object");
  }

  const { bookId, chapterNumber, outputs, options } = body;

  if (typeof bookId !== "string" || !UUID_PATTERN.test(bookId)) {
    throw new BadRequestException("bookId must be a valid UUID");
  }
  if (
    typeof chapterNumber !== "number"
    || !Number.isSafeInteger(chapterNumber)
    || chapterNumber < 1
  ) {
    throw new BadRequestException("chapterNumber must be a positive integer");
  }
  if (
    !Array.isArray(outputs)
    || outputs.length === 0
    || outputs.length > 2
  ) {
    throw new BadRequestException("outputs must contain one or two task types");
  }

  const validatedOutputs: TaskType[] = [];
  for (const output of outputs) {
    if (output !== "summary" && output !== "audio") {
      throw new BadRequestException("outputs contains an unsupported task type");
    }
    if (validatedOutputs.includes(output)) {
      throw new BadRequestException("outputs must not contain duplicates");
    }
    validatedOutputs.push(output);
  }

  const normalizedOptions = normalizeOptions(options);

  return {
    bookId: bookId.toLowerCase(),
    chapterNumber,
    outputs: validatedOutputs,
    options: normalizedOptions,
  };
}

export function fingerprintRequest(input: CreateRequestInput): string {
  return createHash("sha256")
    .update(stableStringify({
      bookId: input.bookId,
      chapterNumber: input.chapterNumber,
      outputs: input.outputs,
      options: input.options,
    }))
    .digest("hex");
}

export function validateIdempotencyKey(value: string | undefined): string {
  if (typeof value !== "string") {
    throw new BadRequestException("Idempotency-Key header is required");
  }
  const key = value.trim();
  if (
    !key
    || key.length > MAX_IDEMPOTENCY_KEY_LENGTH
    || /[\u0000-\u001f\u007f]/.test(key)
  ) {
    throw new BadRequestException("Invalid Idempotency-Key");
  }
  return key;
}

export function validateStatusChangeInput(input: unknown): StatusChangeInput {
  if (!isPlainRecord(input)) {
    throw new UnprocessableEntityException("Status change must be an object");
  }
  const { requestId, task, status, resultId, errorCode } = input;
  if (typeof requestId !== "string" || !UUID_PATTERN.test(requestId)) {
    throw new UnprocessableEntityException("requestId must be a valid UUID");
  }
  if (
    typeof task !== "string"
    || !(TASK_TYPES as readonly string[]).includes(task)
  ) {
    throw new UnprocessableEntityException("Unsupported task type");
  }
  if (status !== "in_progress" && status !== "completed" && status !== "failed") {
    throw new UnprocessableEntityException("Unsupported task status");
  }
  if (status === "completed") {
    if (typeof resultId !== "string" || !UUID_PATTERN.test(resultId)) {
      throw new UnprocessableEntityException(
        "A completed status requires a valid resultId",
      );
    }
    return {
      requestId: requestId.toLowerCase(),
      task: task as TaskType,
      status,
      resultId: resultId.toLowerCase(),
    };
  }
  if (status === "failed") {
    if (
      typeof errorCode !== "string"
      || !/^[A-Z0-9_]{1,80}$/.test(errorCode)
    ) {
      throw new UnprocessableEntityException(
        "A failed status requires a valid errorCode",
      );
    }
    return {
      requestId: requestId.toLowerCase(),
      task: task as TaskType,
      status,
      errorCode,
    };
  }
  return {
    requestId: requestId.toLowerCase(),
    task: task as TaskType,
    status,
  };
}
