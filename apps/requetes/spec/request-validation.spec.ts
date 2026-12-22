import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  BadRequestException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  fingerprintRequest,
  validateCreateRequest,
  validateIdempotencyKey,
  validateStatusChangeInput,
} from "../src/request-validation";

test("request validation normalizes and fingerprints content", () => {
  const bookId = randomUUID();
  const first = validateCreateRequest({
    bookId: bookId.toUpperCase(),
    chapterNumber: 2,
    outputs: ["summary", "audio"],
    options: { language: "fr", speed: 1, summaryLength: "short" },
  });
  const second = validateCreateRequest({
    bookId: bookId.toUpperCase(),
    chapterNumber: 2,
    outputs: ["summary", "audio"],
    options: { summaryLength: "short", speed: 1, language: "fr" },
  });
  assert.equal(first.bookId, bookId.toLowerCase());
  assert.equal(fingerprintRequest(first), fingerprintRequest(second));
});

test("refuse les options privées et les tâches inactives", () => {
  const input = { bookId: randomUUID(), chapterNumber: 1, outputs: ["summary"] };
  for (const options of [{ text: "privé" }, { password: "secret" }, { language: "fr personnel" },
    { speed: 3 }, { speed: NaN }, { summaryLength: "inconnu" }]) {
    assert.throws(() => validateCreateRequest({ ...input, options }), BadRequestException);
  }
  for (const task of ["translation", "concepts", "reading_sheet", "flashcards"]) {
    assert.throws(() => validateCreateRequest({ ...input, outputs: [task] }), BadRequestException);
  }
});

test("request validation rejects malformed requests", () => {
  const validBookId = randomUUID();
  assert.throws(
    () => validateCreateRequest(null),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateCreateRequest({
      bookId: "not-a-uuid",
      chapterNumber: 1,
      outputs: ["summary"],
    }),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateCreateRequest({
      bookId: validBookId,
      chapterNumber: 0,
      outputs: ["summary"],
    }),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateCreateRequest({
      bookId: validBookId,
      chapterNumber: 1,
      outputs: [],
    }),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateCreateRequest({
      bookId: validBookId,
      chapterNumber: 1,
      outputs: ["summary", "summary"],
    }),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateCreateRequest({
      bookId: validBookId,
      chapterNumber: 1,
      outputs: ["unknown"],
    }),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateCreateRequest({
      bookId: validBookId,
      chapterNumber: 1,
      outputs: ["translation"],
      options: {},
    }),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateCreateRequest({
      bookId: validBookId,
      chapterNumber: 1,
      outputs: ["summary"],
      options: { nested: { bad: undefined } },
    }),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateIdempotencyKey(undefined),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.throws(
    () => validateIdempotencyKey("   "),
    (error: unknown) => error instanceof BadRequestException,
  );
  assert.equal(validateIdempotencyKey("  key-1  "), "key-1");
});

test("status change validation enforces terminal payloads", () => {
  const requestId = randomUUID();
  assert.equal(
    validateStatusChangeInput({ requestId, task: "summary", status: "in_progress" }).status,
    "in_progress",
  );
  assert.throws(
    () => validateStatusChangeInput({ requestId, task: "summary", status: "completed" }),
    (error: unknown) => error instanceof UnprocessableEntityException,
  );
  assert.throws(
    () => validateStatusChangeInput({ requestId, task: "summary", status: "failed" }),
    (error: unknown) => error instanceof UnprocessableEntityException,
  );
  const completed = validateStatusChangeInput({
    requestId,
    task: "summary",
    status: "completed",
    resultId: randomUUID(),
  });
  assert.equal(completed.status, "completed");
  const failed = validateStatusChangeInput({
    requestId,
    task: "audio",
    status: "failed",
    errorCode: "TTS_TIMEOUT",
  });
  assert.equal(failed.status, "failed");
});
