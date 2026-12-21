import {
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import type { ChapterInput } from "./types";

export const MAX_PRIVATE_IMPORT_BYTES = 10 * 1024 * 1024;
const MAX_CHAPTERS = 10000;

export function validatePrivateTextFile(fileName: string, bytes: Buffer): string {
  if (!fileName.toLowerCase().endsWith(".txt")) {
    throw new UnsupportedMediaTypeException("Only .txt files are supported");
  }
  if (bytes.length > MAX_PRIVATE_IMPORT_BYTES) {
    throw new PayloadTooLargeException("Text files must not exceed 10 MiB");
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new UnsupportedMediaTypeException("The file must contain valid UTF-8 text");
  }
  if (text.trim().length === 0 || text.includes("\0")) {
    throw new UnsupportedMediaTypeException("The file must contain non-empty UTF-8 text");
  }
  return text;
}

export function splitPrivateTextIntoChapters(text: string): ChapterInput[] {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  const heading = /^(?:chapitre|chapter)\s+([^\n]+)\s*$/gim;
  const matches = [...normalized.matchAll(heading)];
  if (matches.length === 0) {
    return [{ chapterNumber: 1, title: "Chapitre 1", text: normalized.trim() }];
  }

  const chapters: ChapterInput[] = [];
  const prefix = normalized.slice(0, matches[0].index).trim();
  if (prefix) {
    chapters.push({
      chapterNumber: chapters.length + 1,
      title: `Chapitre ${chapters.length + 1}`,
      text: prefix,
    });
  }
  for (const [index, match] of matches.entries()) {
    const start = match.index! + match[0].length;
    const end = matches[index + 1]?.index ?? normalized.length;
    const chapterText = normalized.slice(start, end).trim();
    if (chapterText) {
      chapters.push({
        chapterNumber: chapters.length + 1,
        title: match[0].trim(),
        text: chapterText,
      });
    }
  }
  if (chapters.length === 0) {
    throw new UnsupportedMediaTypeException("The file does not contain readable chapters");
  }
  return chapters;
}

export function validateChapters(input: unknown): ChapterInput[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_CHAPTERS) {
    throw new UnprocessableEntityException("At least one valid chapter is required");
  }

  const chapters: ChapterInput[] = [];
  for (const [index, value] of input.entries()) {
    if (
      value === null
      || typeof value !== "object"
      || !Number.isSafeInteger((value as ChapterInput).chapterNumber)
      || (value as ChapterInput).chapterNumber !== index + 1
      || typeof (value as ChapterInput).title !== "string"
      || typeof (value as ChapterInput).text !== "string"
      || !(value as ChapterInput).text.trim()
    ) {
      throw new UnprocessableEntityException("Chapters must be non-empty and numbered sequentially");
    }
    const chapter = value as ChapterInput;
    if (Buffer.byteLength(chapter.text, "utf8") > 15 * 1024 * 1024) {
      throw new PayloadTooLargeException("A chapter exceeds the MongoDB document limit");
    }
    chapters.push({
      chapterNumber: chapter.chapterNumber,
      title: chapter.title.trim().slice(0, 300) || `Chapitre ${chapter.chapterNumber}`,
      text: chapter.text,
    });
  }
  return chapters;
}

export function fingerprint(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function validateSourceIdentifiers(sourceId: string, sourceWorkId: string): void {
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(sourceId)) {
    throw new UnprocessableEntityException("Invalid configured source identifier");
  }
  if (
    sourceWorkId.length < 1
    || sourceWorkId.length > 200
    || /[\u0000-\u0020]/.test(sourceWorkId)
    || sourceWorkId.includes("://")
  ) {
    throw new UnprocessableEntityException("Invalid source work identifier");
  }
}

export function validateIdempotencyKey(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const key = value.trim();
  if (!key || key.length > 128 || /[\u0000-\u001f]/.test(key)) {
    throw new UnprocessableEntityException("Invalid Idempotency-Key");
  }
  return key;
}
