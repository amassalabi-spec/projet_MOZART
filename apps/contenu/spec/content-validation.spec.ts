import assert from "node:assert/strict";
import test from "node:test";
import { NotFoundException, UnsupportedMediaTypeException } from "@nestjs/common";
import {
  MAX_PRIVATE_IMPORT_BYTES,
  splitPrivateTextIntoChapters,
  validateChapters,
  validateIdempotencyKey,
  validatePrivateTextFile,
  validateSourceIdentifiers,
} from "../src/content-validation";
import { SourceEligibilityClient } from "../src/source-eligibility.client";

test("private text imports enforce UTF-8, .txt and the 10 MiB limit", () => {
  assert.equal(validatePrivateTextFile("roman.txt", Buffer.from("texte", "utf8")), "texte");
  assert.throws(
    () => validatePrivateTextFile("roman.pdf", Buffer.from("texte")),
    UnsupportedMediaTypeException,
  );
  assert.throws(
    () => validatePrivateTextFile("roman.txt", Buffer.from([0xc3, 0x28])),
    UnsupportedMediaTypeException,
  );
  assert.throws(
    () => validatePrivateTextFile("roman.txt", Buffer.alloc(MAX_PRIVATE_IMPORT_BYTES + 1)),
  );
});

test("private text is split at chapter headings and remains one chapter without headings", () => {
  assert.deepEqual(
    splitPrivateTextIntoChapters("Chapitre I\nUn.\n\nChapitre II\nDeux."),
    [
      { chapterNumber: 1, title: "Chapitre I", text: "Un." },
      { chapterNumber: 2, title: "Chapitre II", text: "Deux." },
    ],
  );
  assert.deepEqual(
    splitPrivateTextIntoChapters("Un seul chapitre."),
    [{ chapterNumber: 1, title: "Chapitre 1", text: "Un seul chapitre." }],
  );
});

test("source identifiers, chapter numbering and idempotency keys are validated", () => {
  assert.throws(() => validateSourceIdentifiers("source", "https://example.test/book"));
  assert.throws(() => validateChapters([{ chapterNumber: 2, title: "Chapitre", text: "Texte" }]));
  assert.equal(validateIdempotencyKey(" import-1 "), "import-1");
  assert.throws(() => validateIdempotencyKey(" "));
});

test("source imports require an allowlisted source before consulting Catalog", async () => {
  const previous = process.env.ALLOWED_SOURCE_IDS;
  process.env.ALLOWED_SOURCE_IDS = "trusted-source";
  try {
    await assert.rejects(
      new SourceEligibilityClient().requirePublishable("unlisted-source", "work-1"),
      (error: unknown) =>
        error instanceof NotFoundException && error.getStatus() === 404,
    );
  } finally {
    if (previous === undefined) delete process.env.ALLOWED_SOURCE_IDS;
    else process.env.ALLOWED_SOURCE_IDS = previous;
  }
});
