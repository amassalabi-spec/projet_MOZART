import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { Binary, MongoServerError } from "mongodb";
import { MongoService } from "./mongo.service";
import { SourceEligibilityClient } from "./source-eligibility.client";
import {
  fingerprint,
  splitPrivateTextIntoChapters,
  validateChapters,
  validateIdempotencyKey,
  validatePrivateTextFile,
  validateSourceIdentifiers,
} from "./content-validation";
import type {
  BookDocument,
  ChapterDocument,
  ChapterInput,
  ImportDocument,
  ImportKind,
  OutboxDocument,
  SourceEligibility,
  SourceEligibilityProvider,
} from "./types";

interface AcceptedImport {
  importId: string;
  bookId: string;
  status: string;
  location: string;
}

interface ImportRequest {
  userId: string;
  idempotencyKey?: string;
  requestId: string;
}

@Injectable()
export class ContentService {
  constructor(
    private readonly mongo: MongoService,
    @Inject(SourceEligibilityClient)
    private readonly catalog: SourceEligibilityProvider,
  ) {}

  async requestPrivateImport(
    request: ImportRequest,
    fileName: string,
    bytes: Buffer,
  ): Promise<AcceptedImport> {
    validatePrivateTextFile(fileName, bytes);
    const key = validateIdempotencyKey(request.idempotencyKey);
    return this.createImport({
      ...request,
      idempotencyKey: key,
      kind: "private",
      fingerprint: fingerprint(bytes),
      fileName: basename(fileName),
      content: bytes,
    });
  }

  async requestSourceImport(
    request: ImportRequest,
    sourceId: string,
    sourceWorkId: string,
  ): Promise<AcceptedImport> {
    validateSourceIdentifiers(sourceId, sourceWorkId);
    const key = validateIdempotencyKey(request.idempotencyKey);
    const eligibility = await this.catalog.requirePublishable(sourceId, sourceWorkId);
    return this.createImport({
      ...request,
      idempotencyKey: key,
      kind: "source",
      fingerprint: fingerprint(`${sourceId}\n${sourceWorkId}`),
      sourceId,
      sourceWorkId,
      licenseId: eligibility.licenseId,
      attribution: eligibility.attribution,
    });
  }

  async getImportStatus(importId: string, userId: string): Promise<Record<string, unknown>> {
    const operation = await this.mongo.imports.findOne({ _id: importId, userId });
    if (!operation) throw new NotFoundException("Import not found");
    return {
      importId: operation._id,
      bookId: operation.bookId,
      status: operation.status,
      kind: operation.kind,
      createdAt: operation.createdAt,
      updatedAt: operation.updatedAt,
    };
  }

  async listPrivateBooks(userId: string): Promise<Record<string, unknown>[]> {
    const books = await this.mongo.books
      .find({ visibility: "private", ownerUserId: userId })
      .project({ _id: 1, title: 1, chapterCount: 1, contentVersion: 1, createdAt: 1 })
      .sort({ createdAt: -1 })
      .toArray();
    return books.map((book) => ({
      bookId: book._id,
      title: book.title,
      chapterCount: book.chapterCount,
      contentVersion: book.contentVersion,
      createdAt: book.createdAt,
    }));
  }

  async getBook(bookId: string, userId?: string): Promise<Record<string, unknown>> {
    const book = await this.findAccessibleBook(bookId, userId);
    return this.bookSummary(book);
  }

  async getPrivateBook(bookId: string, userId: string): Promise<Record<string, unknown>> {
    const book = await this.mongo.books.findOne({
      _id: bookId,
      visibility: "private",
      ownerUserId: userId,
    });
    if (!book) throw new NotFoundException("Book not found");
    return this.bookSummary(book);
  }

  async getChapters(bookId: string, userId?: string): Promise<Record<string, unknown>[]> {
    await this.findAccessibleBook(bookId, userId);
    const chapters = await this.mongo.chapters
      .find({ bookId })
      .project({ _id: 0, chapterNumber: 1, title: 1 })
      .sort({ chapterNumber: 1 })
      .toArray();
    return chapters;
  }

  async getChapter(
    bookId: string,
    chapterNumber: number,
    userId?: string,
  ): Promise<Record<string, unknown>> {
    await this.findAccessibleBook(bookId, userId);
    const chapter = await this.mongo.chapters.findOne(
      { bookId, chapterNumber },
      { projection: { _id: 0, bookId: 1, chapterNumber: 1, title: 1, text: 1 } },
    );
    if (!chapter) throw new NotFoundException("Chapter not found");
    return chapter;
  }

  async getInternalImportContent(importId: string): Promise<Record<string, unknown>> {
    const operation = await this.mongo.imports.findOne({
      _id: importId,
      kind: "private",
    });
    if (!operation || operation.status === "failed" || operation.status === "completed") {
      throw new NotFoundException("Import content not found");
    }
    const staged = await this.mongo.stagedContent.findOne({ _id: operation.contentRef });
    if (!staged) throw new NotFoundException("Import content not found");
    return {
      importId,
      userId: operation.userId,
      fileName: staged.fileName,
      content: Buffer.from(staged.content.value()).toString("utf8"),
    };
  }

  async markImportProcessing(importId: string): Promise<Record<string, unknown>> {
    let status: ImportDocument["status"] = "pending";
    await this.mongo.withTransaction(async (session) => {
      const operation = await this.mongo.imports.findOne({ _id: importId }, { session });
      if (!operation) throw new NotFoundException("Import not found");
      status = operation.status;
      if (operation.status !== "pending") return;
      await this.mongo.imports.updateOne(
        { _id: importId, status: "pending" },
        { $set: { status: "processing", updatedAt: new Date() } },
        { session },
      );
      status = "processing";
    });
    return { importId, status };
  }

  async completeImport(
    importId: string,
    titleInput?: unknown,
    chapterInput?: unknown,
  ): Promise<Record<string, unknown>> {
    const operation = await this.mongo.imports.findOne({ _id: importId });
    if (!operation) throw new NotFoundException("Import not found");
    if (operation.status === "completed") {
      return { importId, bookId: operation.bookId, status: operation.status };
    }
    if (operation.status === "failed") {
      throw new ConflictException("A failed import cannot be completed");
    }

    let eligibility: SourceEligibility | undefined;
    let chapters: ChapterInput[];
    let title: string;
    if (operation.kind === "private") {
      const staged = await this.mongo.stagedContent.findOne({ _id: operation.contentRef });
      if (!staged) throw new NotFoundException("Import content not found");
      const text = validatePrivateTextFile(staged.fileName, Buffer.from(staged.content.value()));
      chapters = splitPrivateTextIntoChapters(text);
      title = basename(staged.fileName).replace(/\.txt$/i, "").slice(0, 500) || "Livre importé";
    } else {
      if (!operation.sourceId || !operation.sourceWorkId || !operation.licenseId) {
        throw new ConflictException("Source import is missing validated provenance");
      }
      eligibility = await this.catalog.requirePublishable(operation.sourceId, operation.sourceWorkId);
      if (eligibility.licenseId !== operation.licenseId) {
        throw new ConflictException("Source license changed during import");
      }
      chapters = validateChapters(chapterInput);
      if (typeof titleInput !== "string" || !titleInput.trim() || titleInput.length > 500) {
        throw new UnprocessableEntityException("A valid source work title is required");
      }
      title = titleInput.trim();
    }

    await this.mongo.withTransaction(async (session) => {
      const current = await this.mongo.imports.findOne({ _id: importId }, { session });
      if (!current) throw new NotFoundException("Import not found");
      if (current.status === "completed") return;
      if (current.status === "failed") {
        throw new ConflictException("A failed import cannot be completed");
      }
      const book: BookDocument = {
        _id: current.bookId,
        visibility: current.kind === "private" ? "private" : "public",
        ...(current.kind === "private" ? { ownerUserId: current.userId } : {}),
        title,
        ...(current.kind === "source"
          ? {
              sourceId: current.sourceId,
              sourceWorkId: current.sourceWorkId,
              licenseId: eligibility!.licenseId,
              attribution: eligibility!.attribution,
            }
          : {}),
        contentVersion: 1,
        chapterCount: chapters.length,
        createdAt: new Date(),
      };
      const chapterDocuments: ChapterDocument[] = chapters.map((chapter) => ({
        _id: randomUUID(),
        bookId: current.bookId,
        chapterNumber: chapter.chapterNumber,
        title: chapter.title,
        text: chapter.text,
        createdAt: new Date(),
      }));
      await this.mongo.books.insertOne(book, { session });
      await this.mongo.chapters.insertMany(chapterDocuments, { session, ordered: true });

      if (current.kind === "source") {
        const event = this.createEvent(
          "contenu.importe",
          2,
          current.correlationId,
          {
            bookId: current.bookId,
            contentVersion: 1,
            chapterCount: chapters.length,
            sourceId: current.sourceId!,
            sourceWorkId: current.sourceWorkId!,
            licenseId: eligibility!.licenseId,
          },
        );
        await this.mongo.outbox.insertOne(
          {
            _id: event.id as string,
            topic: "mozart.contenu.importe",
            key: current.bookId,
            event,
            createdAt: new Date(),
          },
          { session },
        );
      } else {
        await this.mongo.stagedContent.deleteOne({ _id: current.contentRef }, { session });
      }

      await this.mongo.imports.updateOne(
        { _id: importId, status: { $in: ["pending", "processing"] } },
        { $set: { status: "completed", updatedAt: new Date() } },
        { session },
      );
    });

    return { importId, bookId: operation.bookId, status: "completed" };
  }

  async failImport(importId: string, errorCodeInput: unknown): Promise<Record<string, unknown>> {
    if (
      typeof errorCodeInput !== "string"
      || !/^[A-Z0-9_]{1,80}$/.test(errorCodeInput)
    ) {
      throw new UnprocessableEntityException("A valid error code is required");
    }
    let status: ImportDocument["status"] = "failed";
    await this.mongo.withTransaction(async (session) => {
      const operation = await this.mongo.imports.findOne({ _id: importId }, { session });
      if (!operation) throw new NotFoundException("Import not found");
      if (operation.status === "completed" || operation.status === "failed") {
        status = operation.status;
        return;
      }
      await this.mongo.imports.updateOne(
        { _id: importId, status: { $in: ["pending", "processing"] } },
        { $set: { status: "failed", errorCode: errorCodeInput, updatedAt: new Date() } },
        { session },
      );
      if (operation.kind === "private") {
        await this.mongo.stagedContent.deleteOne({ _id: operation.contentRef }, { session });
      }
    });
    return { importId, status };
  }

  private async createImport(input: {
    userId: string;
    requestId: string;
    idempotencyKey?: string;
    kind: ImportKind;
    fingerprint: string;
    fileName?: string;
    content?: Buffer;
    sourceId?: string;
    sourceWorkId?: string;
    licenseId?: string;
    attribution?: string;
  }): Promise<AcceptedImport> {
    const importId = randomUUID();
    const bookId = randomUUID();
    const now = new Date();
    const eventType = input.kind === "private"
      ? "contenu.import_prive_demande"
      : "contenu.import_source_demande";
    const eventData = input.kind === "private"
      ? { importId, bookId, userId: input.userId, contentRef: importId }
      : {
          importId,
          bookId,
          sourceId: input.sourceId!,
          sourceWorkId: input.sourceWorkId!,
        };
    const event = this.createEvent(eventType, 2, input.requestId, eventData);

    try {
      await this.mongo.withTransaction(async (session) => {
        const existing = input.idempotencyKey
          ? await this.mongo.imports.findOne(
              { userId: input.userId, idempotencyKey: input.idempotencyKey },
              { session },
            )
          : null;
        if (existing) {
          this.assertSameRequest(existing, input.fingerprint);
          return;
        }

        const operation: ImportDocument = {
          _id: importId,
          kind: input.kind,
          status: "pending",
          userId: input.userId,
          bookId,
          ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
          requestFingerprint: input.fingerprint,
          ...(input.sourceId ? { sourceId: input.sourceId } : {}),
          ...(input.sourceWorkId ? { sourceWorkId: input.sourceWorkId } : {}),
          ...(input.licenseId ? { licenseId: input.licenseId } : {}),
          ...(input.attribution ? { attribution: input.attribution } : {}),
          ...(input.kind === "private" ? { contentRef: importId } : {}),
          correlationId: input.requestId,
          createdAt: now,
          updatedAt: now,
        };
        await this.mongo.imports.insertOne(operation, { session });

        if (input.kind === "private") {
          await this.mongo.stagedContent.insertOne(
            {
              _id: importId,
              importId,
              userId: input.userId,
              fileName: input.fileName!,
              content: new Binary(input.content!),
              createdAt: now,
            },
            { session },
          );
        }
        const outbox: OutboxDocument = {
          _id: event.id as string,
          topic: "mozart.contenu.imports-demandes",
          key: importId,
          event,
          createdAt: now,
        };
        await this.mongo.outbox.insertOne(outbox, { session });
      });
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== 11000 || !input.idempotencyKey) {
        throw error;
      }
      const existing = await this.mongo.imports.findOne({
        userId: input.userId,
        idempotencyKey: input.idempotencyKey,
      });
      if (!existing) throw error;
      this.assertSameRequest(existing, input.fingerprint);
      return this.acceptedImport(existing._id, existing.bookId, existing.status);
    }

    if (input.idempotencyKey) {
      const existing = await this.mongo.imports.findOne({
        userId: input.userId,
        idempotencyKey: input.idempotencyKey,
      });
      if (existing) return this.acceptedImport(existing._id, existing.bookId, existing.status);
    }
    return this.acceptedImport(importId, bookId, "pending");
  }

  private async findAccessibleBook(bookId: string, userId?: string): Promise<BookDocument> {
    const book = await this.mongo.books.findOne(
      userId
        ? {
            _id: bookId,
            $or: [
              { visibility: "public" },
              { visibility: "private", ownerUserId: userId },
            ],
          }
        : { _id: bookId, visibility: "public" },
    );
    if (!book) throw new NotFoundException("Book not found");
    return book;
  }

  private bookSummary(book: BookDocument): Record<string, unknown> {
    return {
      bookId: book._id,
      title: book.title,
      visibility: book.visibility,
      chapterCount: book.chapterCount,
      contentVersion: book.contentVersion,
      ...(book.visibility === "public"
        ? {
            sourceId: book.sourceId,
            sourceWorkId: book.sourceWorkId,
            licenseId: book.licenseId,
            attribution: book.attribution,
          }
        : {}),
      createdAt: book.createdAt,
    };
  }

  private acceptedImport(
    importId: string,
    bookId: string,
    status: string,
  ): AcceptedImport {
    return {
      importId,
      bookId,
      status,
      location: `/api/v1/imports/${importId}`,
    };
  }

  private assertSameRequest(existing: ImportDocument, requestFingerprint: string): void {
    if (existing.requestFingerprint !== requestFingerprint) {
      throw new ConflictException("Idempotency-Key was already used with different content");
    }
  }

  private createEvent(
    type: string,
    version: 2,
    correlationId: string,
    data: Record<string, unknown>,
  ): Record<string, unknown> {
    return {
      id: randomUUID(),
      type,
      version,
      source: "contenu",
      time: new Date().toISOString(),
      correlationId,
      data,
    };
  }
}
