import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
  UnprocessableEntityException,
} from "@nestjs/common";
import type { ResultTask } from "./types";

export const MAX_RESULT_TEXT_BYTES = 1024 * 1024;
export const MAX_RESULT_AUDIO_BYTES = 8 * 1024 * 1024;
export const MAX_OPTIONS_BYTES = 16 * 1024;

const TASKS: readonly ResultTask[] = [
  "summary",
  "audio",
  "translation",
  "reading_sheet",
  "flashcards",
  "concepts",
];

export interface ResolveInput {
  requestId: string;
  userId: string;
  bookId: string;
  chapterNumber: number;
  task: ResultTask;
  options: Record<string, unknown>;
  optionsFingerprint: string;
  processorVersion: string;
}

export interface StoreInput {
  requestId: string;
  task: ResultTask;
  userId: string;
  bookId?: string;
  chapterNumber?: number;
  options?: Record<string, unknown>;
  optionsFingerprint?: string;
  processorVersion?: string;
  text?: string;
  audio?: Buffer;
  mimeType?: string;
}

export type ByteRange = { start: number; end: number };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function validateUuid(value: unknown, field: string): string {
  if (
    typeof value !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw new BadRequestException(`${field} must be a valid UUID`);
  }
  return value.toLowerCase();
}

export function validateTask(value: unknown): ResultTask {
  if (typeof value !== "string" || !TASKS.includes(value as ResultTask)) {
    throw new BadRequestException("Unsupported result task");
  }
  return value as ResultTask;
}

export function validateProcessorVersion(value: unknown): string {
  if (
    typeof value !== "string"
    || value.trim().length === 0
    || value.length > 200
    || /[\u0000-\u001f]/.test(value)
  ) {
    throw new BadRequestException("processorVersion is invalid");
  }
  return value.trim();
}

function validateJsonValue(value: unknown, depth: number): void {
  if (depth > 20) {
    throw new BadRequestException("Options are too deeply nested");
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new BadRequestException("Options contain a non-finite number");
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) validateJsonValue(entry, depth + 1);
    return;
  }
  if (isPlainRecord(value)) {
    for (const entry of Object.values(value)) validateJsonValue(entry, depth + 1);
    return;
  }
  throw new BadRequestException("Options must be JSON values");
}

function sortedJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedJsonValue);
  if (isPlainRecord(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortedJsonValue(value[key]);
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortedJsonValue(value));
}

export function validateOptions(value: unknown): {
  options: Record<string, unknown>;
  optionsFingerprint: string;
} {
  if (!isPlainRecord(value)) {
    throw new BadRequestException("options must be a JSON object");
  }
  validateJsonValue(value, 0);
  const optionsFingerprint = canonicalJson(value);
  if (Buffer.byteLength(optionsFingerprint, "utf8") > MAX_OPTIONS_BYTES) {
    throw new PayloadTooLargeException("options are too large");
  }
  return { options: value, optionsFingerprint };
}

export function validateResolveInput(body: unknown): ResolveInput {
  if (!isPlainRecord(body)) {
    throw new BadRequestException("A JSON object is required");
  }
  const requestId = validateUuid(body.requestId, "requestId");
  const userId = validateUuid(body.userId, "userId");
  const bookId = validateUuid(body.bookId, "bookId");
  if (!Number.isSafeInteger(body.chapterNumber) || (body.chapterNumber as number) < 1) {
    throw new BadRequestException("chapterNumber must be a positive integer");
  }
  const task = validateTask(body.task);
  const { options, optionsFingerprint } = validateOptions(body.options);
  const processorVersion = validateProcessorVersion(body.processorVersion);
  return {
    requestId,
    userId,
    bookId,
    chapterNumber: body.chapterNumber as number,
    task,
    options,
    optionsFingerprint,
    processorVersion,
  };
}

export function validateStoreInput(
  requestIdInput: unknown,
  taskInput: unknown,
  body: unknown,
): StoreInput {
  const requestId = validateUuid(requestIdInput, "requestId");
  const task = validateTask(taskInput);
  if (!isPlainRecord(body)) {
    throw new BadRequestException("A JSON object is required");
  }
  const userId = validateUuid(body.userId, "userId");
  if (body.kind !== undefined && body.kind !== task) {
    throw new BadRequestException("kind must match the result task");
  }

  const result: StoreInput = { requestId, task, userId };
  if (body.bookId !== undefined) result.bookId = validateUuid(body.bookId, "bookId");
  if (body.chapterNumber !== undefined) {
    if (!Number.isSafeInteger(body.chapterNumber) || (body.chapterNumber as number) < 1) {
      throw new BadRequestException("chapterNumber must be a positive integer");
    }
    result.chapterNumber = body.chapterNumber as number;
  }
  if (body.options !== undefined) {
    const validated = validateOptions(body.options);
    result.options = validated.options;
    result.optionsFingerprint = validated.optionsFingerprint;
  }
  if (body.processorVersion !== undefined) {
    result.processorVersion = validateProcessorVersion(body.processorVersion);
  }

  if (task === "summary") {
    if (typeof body.text !== "string" || body.text.trim().length === 0) {
      throw new UnprocessableEntityException("A non-empty summary text is required");
    }
    if (Buffer.byteLength(body.text, "utf8") > MAX_RESULT_TEXT_BYTES) {
      throw new PayloadTooLargeException("Summary text exceeds the MongoDB-safe result limit");
    }
    result.text = body.text;
    return result;
  }

  if (task === "audio") {
    const encoded = body.audioBase64 ?? body.audio;
    if (typeof encoded !== "string" || encoded.length === 0) {
      throw new UnprocessableEntityException("A base64 WAV payload is required");
    }
    if (
      encoded.length % 4 !== 0
      || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)
    ) {
      throw new BadRequestException("audioBase64 is not valid base64");
    }
    if (encoded.length > Math.ceil(MAX_RESULT_AUDIO_BYTES / 3) * 4 + 4) {
      throw new PayloadTooLargeException("Audio exceeds the allowed size");
    }
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > MAX_RESULT_AUDIO_BYTES) {
      throw new PayloadTooLargeException("Audio exceeds the allowed size");
    }
    validateWav(bytes);
    if (body.mimeType !== undefined && body.mimeType !== "audio/wav") {
      throw new UnsupportedMediaTypeException("Only audio/wav results are supported");
    }
    result.audio = bytes;
    result.mimeType = "audio/wav";
    return result;
  }

  throw new UnprocessableEntityException("This result task is not supported by the MVP");
}

export function validateWav(bytes: Buffer): void {
  if (
    bytes.length < 44
    || bytes.toString("ascii", 0, 4) !== "RIFF"
    || bytes.toString("ascii", 8, 12) !== "WAVE"
  ) {
    throw new UnsupportedMediaTypeException("Audio must be a RIFF/WAVE file");
  }

  let offset = 12;
  let foundFormat = false;
  let dataBytes = 0;
  while (offset + 8 <= bytes.length) {
    const chunkId = bytes.toString("ascii", offset, offset + 4);
    const chunkSize = bytes.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    if (chunkSize > bytes.length - dataStart) {
      throw new UnsupportedMediaTypeException("Truncated WAV chunk");
    }
    if (chunkId === "fmt ") {
      if (chunkSize < 16) {
        throw new UnsupportedMediaTypeException("Invalid WAV format chunk");
      }
      const audioFormat = bytes.readUInt16LE(dataStart);
      const channels = bytes.readUInt16LE(dataStart + 2);
      const sampleRate = bytes.readUInt32LE(dataStart + 4);
      const bitsPerSample = bytes.readUInt16LE(dataStart + 14);
      if (
        audioFormat !== 1
        || (channels !== 1 && channels !== 2)
        || sampleRate < 1
        || bitsPerSample !== 16
      ) {
        throw new UnsupportedMediaTypeException("Unsupported WAV encoding");
      }
      foundFormat = true;
    } else if (chunkId === "data") {
      if (chunkSize === 0) {
        throw new UnsupportedMediaTypeException("WAV audio data is empty");
      }
      dataBytes = chunkSize;
    }
    offset = dataStart + chunkSize + (chunkSize % 2);
  }
  if (!foundFormat || dataBytes === 0) {
    throw new UnsupportedMediaTypeException("WAV file is missing format or audio data");
  }
}

export function parseRangeHeader(
  header: string | undefined,
  totalBytes: number,
): ByteRange | "invalid" | null {
  if (header === undefined || header.trim() === "") return null;
  const value = header.trim();
  if (!value.startsWith("bytes=") || value.includes(",")) return "invalid";
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (match[1] === "" && match[2] === "") || totalBytes <= 0) return "invalid";

  if (match[1] === "") {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return "invalid";
    const start = Math.max(0, totalBytes - suffixLength);
    return { start, end: totalBytes - 1 };
  }

  const start = Number(match[1]);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalBytes) return "invalid";
  if (match[2] === "") return { start, end: totalBytes - 1 };
  const requestedEnd = Number(match[2]);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) return "invalid";
  return { start, end: Math.min(requestedEnd, totalBytes - 1) };
}
