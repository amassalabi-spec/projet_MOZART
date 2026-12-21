import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import {
  MAX_RESULT_TEXT_BYTES,
  parseRangeHeader,
  validateResolveInput,
  validateStoreInput,
  validateWav,
} from "../src/result-validation";

function wavBytes(dataBytes = 64): Buffer {
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16_000, 24);
  buffer.writeUInt32LE(32_000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataBytes, 40);
  for (let index = 0; index < dataBytes; index += 2) {
    buffer.writeInt16LE(index + 1, 44 + index);
  }
  return buffer;
}

test("range parsing accepts valid single ranges and rejects invalid ones", () => {
  assert.equal(parseRangeHeader(undefined, 100), null);
  assert.deepEqual(parseRangeHeader("bytes=0-9", 100), { start: 0, end: 9 });
  assert.deepEqual(parseRangeHeader("bytes=90-", 100), { start: 90, end: 99 });
  assert.deepEqual(parseRangeHeader("bytes=-10", 100), { start: 90, end: 99 });
  assert.deepEqual(parseRangeHeader("bytes=95-200", 100), { start: 95, end: 99 });
  assert.equal(parseRangeHeader("bytes=100-", 100), "invalid");
  assert.equal(parseRangeHeader("bytes=20-10", 100), "invalid");
  assert.equal(parseRangeHeader("bytes=0-1,4-5", 100), "invalid");
  assert.equal(parseRangeHeader("items=0-1", 100), "invalid");
  assert.equal(parseRangeHeader("bytes=-0", 100), "invalid");
  assert.equal(parseRangeHeader("bytes=0-", 0), "invalid");
});

test("WAV validation accepts PCM audio and rejects malformed payloads", () => {
  validateWav(wavBytes());
  assert.throws(
    () => validateWav(Buffer.from("not a wav")),
    (error: unknown) => error instanceof UnsupportedMediaTypeException,
  );
  assert.throws(
    () => validateWav(wavBytes().subarray(0, 40)),
    (error: unknown) => error instanceof UnsupportedMediaTypeException,
  );
  const emptyData = Buffer.alloc(44);
  emptyData.write("RIFF", 0, "ascii");
  emptyData.writeUInt32LE(36, 4);
  emptyData.write("WAVE", 8, "ascii");
  emptyData.write("fmt ", 12, "ascii");
  emptyData.writeUInt32LE(16, 16);
  emptyData.writeUInt16LE(1, 20);
  emptyData.writeUInt16LE(1, 22);
  emptyData.writeUInt32LE(16_000, 24);
  emptyData.writeUInt32LE(32_000, 28);
  emptyData.writeUInt16LE(2, 32);
  emptyData.writeUInt16LE(16, 34);
  emptyData.write("data", 36, "ascii");
  emptyData.writeUInt32LE(0, 40);
  assert.throws(
    () => validateWav(emptyData),
    (error: unknown) => error instanceof UnsupportedMediaTypeException,
  );
});

test("resolve and store inputs are validated against contract limits", () => {
  const requestId = randomUUID();
  const userId = randomUUID();
  const bookId = randomUUID();
  const resolved = validateResolveInput({
    requestId,
    userId,
    bookId,
    chapterNumber: 2,
    task: "summary",
    options: { language: "fr", summaryLength: "short" },
    processorVersion: "1.0.0",
  });
  assert.equal(resolved.optionsFingerprint, '{"language":"fr","summaryLength":"short"}');

  assert.throws(
    () => validateResolveInput({
      requestId: "bad",
      userId,
      bookId,
      chapterNumber: 2,
      task: "summary",
      options: {},
      processorVersion: "1.0.0",
    }),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateResolveInput({
      requestId,
      userId,
      bookId,
      chapterNumber: 2,
      task: "summary",
      options: [],
      processorVersion: "1.0.0",
    }),
    (error: unknown) => error instanceof BadRequestException,
  );

  const summary = validateStoreInput(requestId, "summary", { userId, text: "Résumé" });
  assert.equal(summary.text, "Résumé");
  assert.throws(
    () => validateStoreInput(requestId, "summary", {
      userId,
      text: "a".repeat(MAX_RESULT_TEXT_BYTES + 1),
    }),
    (error: unknown) => error instanceof PayloadTooLargeException,
  );
  assert.throws(
    () => validateStoreInput(requestId, "audio", {
      userId,
      audioBase64: Buffer.from("broken").toString("base64"),
    }),
    (error: unknown) => error instanceof UnsupportedMediaTypeException,
  );
  const audio = validateStoreInput(requestId, "audio", {
    userId,
    audioBase64: wavBytes().toString("base64"),
  });
  assert.equal(audio.mimeType, "audio/wav");
  assert.equal(audio.audio?.length, 108);
});
