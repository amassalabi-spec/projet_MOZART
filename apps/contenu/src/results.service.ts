import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import {
  type GridFSBucketReadStream,
  MongoServerError,
  ObjectId,
} from "mongodb";
import { MongoService } from "./mongo.service";
import { SourceEligibilityClient } from "./source-eligibility.client";
import {
  canonicalJson,
  type ByteRange,
  validateResolveInput,
  validateStoreInput,
} from "./result-validation";
import type {
  ArtifactDocument,
  BookDocument,
  ResultContextDocument,
  ResultDocument,
  ResultProvenance,
  ResultTask,
  SourceEligibility,
  SourceEligibilityProvider,
} from "./types";

interface ValidatedMedia {
  fileId: ObjectId;
  mediaId: string;
  mimeType: string;
  byteLength: number;
}

interface StoredAudio {
  mediaId: string;
  fileId: ObjectId;
  mimeType: string;
  byteLength: number;
}

@Injectable()
export class ResultsService {
  constructor(
    private readonly mongo: MongoService,
    @Inject(SourceEligibilityClient)
    private readonly catalog: SourceEligibilityProvider,
  ) {}

  async resolveCache(body: unknown): Promise<{ cacheHit: boolean; resultId?: string }> {
    const input = validateResolveInput(body);
    const book = await this.mongo.books.findOne({ _id: input.bookId });
    if (
      !book
      || (book.visibility === "private" && book.ownerUserId !== input.userId)
    ) {
      throw new NotFoundException("Book not found");
    }
    const chapter = await this.mongo.chapters.findOne(
      { bookId: input.bookId, chapterNumber: input.chapterNumber },
      { projection: { _id: 1 } },
    );
    if (!chapter) throw new NotFoundException("Chapter not found");

    const contextId = this.contextId(input.requestId, input.task);
    let context = await this.mongo.resultContexts.findOne({ _id: contextId });
    if (context) {
      this.assertSameContext(context, input, book);
    } else {
      const eligibility = await this.resolveShareEligibility(book);
      const shareable = eligibility !== null;
      const cacheKey = eligibility ? this.cacheKey(book, input, eligibility) : undefined;
      const provenance = eligibility
        ? this.provenanceFor(book, eligibility)
        : undefined;
      const now = new Date();
      const candidate: ResultContextDocument = {
        _id: contextId,
        requestId: input.requestId,
        task: input.task,
        userId: input.userId,
        bookId: input.bookId,
        chapterNumber: input.chapterNumber,
        contentVersion: book.contentVersion,
        options: input.options,
        optionsFingerprint: input.optionsFingerprint,
        processorVersion: input.processorVersion,
        shareable,
        ...(cacheKey ? { cacheKey } : {}),
        ...(provenance ? { provenance } : {}),
        createdAt: now,
        updatedAt: now,
      };
      try {
        await this.mongo.resultContexts.updateOne(
          { _id: contextId },
          { $setOnInsert: candidate },
          { upsert: true },
        );
      } catch (error) {
        if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
      }
      context = await this.mongo.resultContexts.findOne({ _id: contextId });
      if (!context) {
        throw new ServiceUnavailableException("Result context could not be stored");
      }
      this.assertSameContext(context, input, book);
    }

    if (book.visibility !== "public" && (context.shareable || context.cacheKey || context.provenance)) {
      await this.mongo.resultContexts.updateOne(
        { _id: contextId },
        {
          $set: { shareable: false, updatedAt: new Date() },
          $unset: { cacheKey: "", provenance: "" },
        },
      );
      context = {
        ...context,
        shareable: false,
        cacheKey: undefined,
        provenance: undefined,
        updatedAt: new Date(),
      };
    }

    const existingResult = await this.mongo.results.findOne({
      requestId: input.requestId,
      task: input.task,
    });
    if (existingResult) {
      return { cacheHit: true, resultId: existingResult._id };
    }

    if (book.visibility === "public") {
      const eligibility = await this.resolveShareEligibility(book);
      if (eligibility) {
        const cacheKey = this.cacheKey(book, input, eligibility);
        const provenance = this.provenanceFor(book, eligibility);
        if (
          !context.shareable
          || context.cacheKey !== cacheKey
          || context.provenance?.licenseId !== provenance.licenseId
        ) {
          await this.mongo.resultContexts.updateOne(
            { _id: contextId },
            {
              $set: {
                shareable: true,
                cacheKey,
                provenance,
                updatedAt: new Date(),
              },
            },
          );
          context = {
            ...context,
            shareable: true,
            cacheKey,
            provenance,
            updatedAt: new Date(),
          };
        }
      } else if (context.shareable || context.cacheKey || context.provenance) {
        await this.mongo.resultContexts.updateOne(
          { _id: contextId },
          {
            $set: { shareable: false, updatedAt: new Date() },
            $unset: { cacheKey: "", provenance: "" },
          },
        );
        context = {
          ...context,
          shareable: false,
          cacheKey: undefined,
          provenance: undefined,
          updatedAt: new Date(),
        };
      }
    }

    if (context.shareable && context.cacheKey && context.provenance) {
      const artifact = await this.mongo.artifacts.findOne({ cacheKey: context.cacheKey });
      if (artifact && this.artifactMatchesContext(artifact, context)) {
        if (await this.isUsableArtifact(artifact)) {
          const result = await this.createReferenceResult(context, artifact);
          return { cacheHit: true, resultId: result._id };
        }
      }
    }
    return { cacheHit: false };
  }

  async storeResult(
    requestIdInput: unknown,
    taskInput: unknown,
    body: unknown,
  ): Promise<Record<string, unknown>> {
    const input = validateStoreInput(requestIdInput, taskInput, body);
    const context = await this.mongo.resultContexts.findOne({
      _id: this.contextId(input.requestId, input.task),
    });
    if (!context) {
      throw new ConflictException("A result resolution context is required before storing a result");
    }
    if (context.userId !== input.userId) {
      throw new ConflictException("Result owner conflicts with the resolution context");
    }
    if (
      (input.bookId !== undefined && input.bookId !== context.bookId)
      || (input.chapterNumber !== undefined && input.chapterNumber !== context.chapterNumber)
      || (input.optionsFingerprint !== undefined
        && input.optionsFingerprint !== context.optionsFingerprint)
      || (input.processorVersion !== undefined
        && input.processorVersion !== context.processorVersion)
    ) {
      throw new ConflictException("Result payload conflicts with the resolution context");
    }

    const existing = await this.mongo.results.findOne({
      requestId: input.requestId,
      task: input.task,
    });
    if (existing) {
      if (existing.userId !== input.userId) {
        throw new ConflictException("Result owner conflicts with the existing result");
      }
      return this.internalView(existing);
    }

    const shareable = await this.confirmContextSharing(context);
    if (!shareable && context.shareable) {
      await this.mongo.resultContexts.updateOne(
        { _id: context._id },
        {
          $set: { shareable: false, updatedAt: new Date() },
          $unset: { cacheKey: "", provenance: "" },
        },
      );
      context.shareable = false;
      context.cacheKey = undefined;
      context.provenance = undefined;
    }

    if (input.task === "summary") {
      const text = input.text!;
      if (shareable && context.cacheKey && context.provenance) {
        const artifact = await this.upsertSummaryArtifact(context, text);
        const result = await this.insertReferenceResult(context, artifact);
        return this.internalView(result);
      }
      const now = new Date();
      const result: ResultDocument = {
        _id: randomUUID(),
        requestId: input.requestId,
        task: input.task,
        userId: input.userId,
        bookId: context.bookId,
        chapterNumber: context.chapterNumber,
        contentVersion: context.contentVersion,
        kind: input.task,
        options: context.options,
        processorVersion: context.processorVersion,
        shareable: false,
        text,
        createdAt: now,
        updatedAt: now,
      };
      const stored = await this.insertResult(result);
      return this.internalView(stored);
    }

    if (input.task === "audio") {
      const bytes = input.audio!;
      if (shareable && context.cacheKey && context.provenance) {
        const existingArtifact = await this.mongo.artifacts.findOne({
          cacheKey: context.cacheKey,
        });
        if (
          existingArtifact
          && this.artifactMatchesContext(existingArtifact, context)
          && await this.isUsableArtifact(existingArtifact)
        ) {
          const result = await this.insertReferenceResult(context, existingArtifact);
          return this.internalView(result);
        }

        const uploaded = await this.uploadAudioStaging(input.requestId, input.task, input.userId, bytes);
        const artifact = await this.upsertAudioArtifact(context, uploaded);
        if (artifact.fileId && !artifact.fileId.equals(uploaded.fileId)) {
          await this.deleteFileQuietly(uploaded.fileId);
        }
        const result = await this.insertReferenceResult(context, artifact);
        return this.internalView(result);
      }

      const uploaded = await this.uploadAudioStaging(input.requestId, input.task, input.userId, bytes);
      try {
        const now = new Date();
        const result: ResultDocument = {
          _id: randomUUID(),
          requestId: input.requestId,
          task: input.task,
          userId: input.userId,
          bookId: context.bookId,
          chapterNumber: context.chapterNumber,
          contentVersion: context.contentVersion,
          kind: input.task,
          options: context.options,
          processorVersion: context.processorVersion,
          shareable: false,
          mediaId: uploaded.mediaId,
          fileId: uploaded.fileId,
          mimeType: uploaded.mimeType,
          byteLength: uploaded.byteLength,
          createdAt: now,
          updatedAt: now,
        };
        const stored = await this.insertResult(result);
        if (stored._id !== result._id) {
          await this.deleteFileQuietly(uploaded.fileId);
        }
        return this.internalView(stored);
      } catch (error) {
        await this.deleteFileQuietly(uploaded.fileId);
        throw error;
      }
    }

    throw new UnprocessableEntityException("This result task is not supported by the MVP");
  }

  async getInternalResult(
    requestIdInput: unknown,
    taskInput: unknown,
  ): Promise<Record<string, unknown>> {
    const requestId = this.requireUuid(requestIdInput);
    const task = this.requireTask(taskInput);
    const result = await this.mongo.results.findOne({ requestId, task });
    if (!result) throw new NotFoundException("Result not found");
    return this.internalView(result);
  }

  async getPublicResult(resultIdInput: unknown, userId: string): Promise<Record<string, unknown>> {
    const resultId = this.requireUuid(resultIdInput);
    const result = await this.mongo.results.findOne({ _id: resultId, userId });
    if (!result) throw new NotFoundException("Result not found");
    return this.publicView(result);
  }

  async getOwnedMedia(
    mediaIdInput: unknown,
    userId: string,
  ): Promise<{ fileId: ObjectId; totalBytes: number; mimeType: string }> {
    const mediaId = this.requireUuid(mediaIdInput);
    const result = await this.mongo.results.findOne({ mediaId, userId });
    if (!result || !result.fileId) throw new NotFoundException("Media not found");
    const file = await this.mongo.db.collection("media.files").findOne({ _id: result.fileId });
    if (!file || (file.metadata as { status?: unknown } | undefined)?.status !== "validated") {
      throw new NotFoundException("Media not found");
    }
    const totalBytes = typeof file.length === "number" ? file.length : result.byteLength;
    if (typeof totalBytes !== "number" || totalBytes <= 0) {
      throw new NotFoundException("Media not found");
    }
    return {
      fileId: result.fileId,
      totalBytes,
      mimeType: result.mimeType ?? "audio/wav",
    };
  }

  openMediaStream(fileId: ObjectId, range?: ByteRange): GridFSBucketReadStream {
    return this.mongo.mediaBucket().openDownloadStream(
      fileId,
      range ? { start: range.start, end: range.end + 1 } : undefined,
    );
  }

  private async resolveShareEligibility(book: BookDocument): Promise<SourceEligibility | null> {
    if (
      book.visibility !== "public"
      || !book.sourceId
      || !book.sourceWorkId
    ) {
      return null;
    }
    try {
      if (typeof this.catalog.checkShareable === "function") {
        const eligibility = await this.catalog.checkShareable(book.sourceId, book.sourceWorkId);
        return eligibility?.shareable ? eligibility : null;
      }
      const eligibility = await this.catalog.requirePublishable(book.sourceId, book.sourceWorkId);
      return eligibility.shareable ? eligibility : null;
    } catch {
      return null;
    }
  }

  private async confirmContextSharing(context: ResultContextDocument): Promise<boolean> {
    if (!context.shareable || !context.cacheKey || !context.provenance) return false;
    const { sourceId, sourceWorkId, licenseId } = context.provenance;
    const book = await this.mongo.books.findOne({ _id: context.bookId });
    if (
      !book
      || book.visibility !== "public"
      || book.sourceId !== sourceId
      || book.sourceWorkId !== sourceWorkId
      || book.contentVersion !== context.contentVersion
    ) {
      return false;
    }
    try {
      const eligibility = typeof this.catalog.checkShareable === "function"
        ? await this.catalog.checkShareable(sourceId, sourceWorkId)
        : await this.catalog.requirePublishable(sourceId, sourceWorkId);
      return Boolean(
        eligibility
        && eligibility.shareable
        && eligibility.licenseId === licenseId,
      );
    } catch {
      return false;
    }
  }

  private provenanceFor(book: BookDocument, eligibility: SourceEligibility): ResultProvenance {
    return {
      sourceId: book.sourceId!,
      sourceWorkId: book.sourceWorkId!,
      licenseId: eligibility.licenseId,
      ...(eligibility.attribution !== undefined
        ? { attribution: eligibility.attribution }
        : {}),
    };
  }

  private cacheKey(
    book: BookDocument,
    input: ReturnType<typeof validateResolveInput>,
    eligibility: SourceEligibility,
  ): string {
    const canonical = canonicalJson({
      sourceId: book.sourceId,
      sourceWorkId: book.sourceWorkId,
      contentVersion: book.contentVersion,
      chapterNumber: input.chapterNumber,
      task: input.task,
      options: input.options,
      processorVersion: input.processorVersion,
      licenseId: eligibility.licenseId,
    });
    return createHash("sha256").update(canonical).digest("hex");
  }

  private contextId(requestId: string, task: ResultTask): string {
    return `${requestId}:${task}`;
  }

  private assertSameContext(
    context: ResultContextDocument,
    input: ReturnType<typeof validateResolveInput>,
    book: BookDocument,
  ): void {
    if (
      context.userId !== input.userId
      || context.bookId !== input.bookId
      || context.chapterNumber !== input.chapterNumber
      || context.task !== input.task
      || context.contentVersion !== book.contentVersion
      || context.optionsFingerprint !== input.optionsFingerprint
      || context.processorVersion !== input.processorVersion
    ) {
      throw new ConflictException("Result resolution context conflicts with an existing request");
    }
  }

  private artifactMatchesContext(
    artifact: ArtifactDocument,
    context: ResultContextDocument,
  ): boolean {
    return artifact.task === context.task
      && artifact.contentVersion === context.contentVersion
      && artifact.chapterNumber === context.chapterNumber
      && artifact.optionsFingerprint === context.optionsFingerprint
      && artifact.processorVersion === context.processorVersion
      && artifact.provenance.sourceId === context.provenance?.sourceId
      && artifact.provenance.sourceWorkId === context.provenance?.sourceWorkId
      && artifact.provenance.licenseId === context.provenance?.licenseId;
  }

  private async isUsableArtifact(artifact: ArtifactDocument): Promise<boolean> {
    if (artifact.task === "summary") {
      return typeof artifact.text === "string" && artifact.text.length > 0;
    }
    if (artifact.task === "audio") {
      if (!artifact.fileId || !artifact.mediaId) return false;
      const file = await this.mongo.db.collection("media.files").findOne({ _id: artifact.fileId });
      return Boolean(
        file
        && (file.metadata as { status?: unknown } | undefined)?.status === "validated"
        && typeof file.length === "number"
        && file.length > 0,
      );
    }
    return false;
  }

  private async createReferenceResult(
    context: ResultContextDocument,
    artifact: ArtifactDocument,
  ): Promise<ResultDocument> {
    return this.insertReferenceResult(context, artifact);
  }

  private async insertReferenceResult(
    context: ResultContextDocument,
    artifact: ArtifactDocument,
  ): Promise<ResultDocument> {
    const now = new Date();
    const result: ResultDocument = {
      _id: randomUUID(),
      requestId: context.requestId,
      task: context.task,
      userId: context.userId,
      bookId: context.bookId,
      chapterNumber: context.chapterNumber,
      contentVersion: context.contentVersion,
      kind: artifact.kind,
      options: context.options,
      processorVersion: context.processorVersion,
      shareable: true,
      artifactId: artifact._id,
      ...(artifact.mediaId ? { mediaId: artifact.mediaId } : {}),
      ...(artifact.fileId ? { fileId: artifact.fileId } : {}),
      ...(artifact.mimeType ? { mimeType: artifact.mimeType } : {}),
      ...(artifact.byteLength !== undefined ? { byteLength: artifact.byteLength } : {}),
      createdAt: now,
      updatedAt: now,
    };
    return this.insertResult(result);
  }

  private async insertResult(result: ResultDocument): Promise<ResultDocument> {
    try {
      await this.mongo.results.insertOne(result);
      return result;
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
      const existing = await this.mongo.results.findOne({
        requestId: result.requestId,
        task: result.task,
      });
      if (!existing) throw error;
      if (existing.userId !== result.userId) {
        throw new ConflictException("Result owner conflicts with the existing result");
      }
      return existing;
    }
  }

  private async upsertSummaryArtifact(
    context: ResultContextDocument,
    text: string,
  ): Promise<ArtifactDocument> {
    const now = new Date();
    const artifact: ArtifactDocument = {
      _id: randomUUID(),
      cacheKey: context.cacheKey!,
      task: context.task,
      kind: context.task,
      text,
      provenance: context.provenance!,
      contentVersion: context.contentVersion,
      chapterNumber: context.chapterNumber,
      options: context.options,
      optionsFingerprint: context.optionsFingerprint,
      processorVersion: context.processorVersion,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.mongo.artifacts.insertOne(artifact);
      return artifact;
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
      const existing = await this.mongo.artifacts.findOne({ cacheKey: artifact.cacheKey });
      if (!existing) throw error;
      if (typeof existing.text === "string" && existing.text.length > 0) {
        return existing;
      }
      await this.mongo.artifacts.updateOne(
        { _id: existing._id },
        {
          $set: {
            text: artifact.text,
            provenance: artifact.provenance,
            contentVersion: artifact.contentVersion,
            chapterNumber: artifact.chapterNumber,
            options: artifact.options,
            optionsFingerprint: artifact.optionsFingerprint,
            processorVersion: artifact.processorVersion,
            updatedAt: now,
          },
        },
      );
      return { ...existing, ...artifact, _id: existing._id, createdAt: existing.createdAt };
    }
  }

  private async upsertAudioArtifact(
    context: ResultContextDocument,
    uploaded: StoredAudio,
  ): Promise<ArtifactDocument> {
    const now = new Date();
    const artifact: ArtifactDocument = {
      _id: randomUUID(),
      cacheKey: context.cacheKey!,
      task: context.task,
      kind: context.task,
      mediaId: uploaded.mediaId,
      fileId: uploaded.fileId,
      mimeType: uploaded.mimeType,
      byteLength: uploaded.byteLength,
      provenance: context.provenance!,
      contentVersion: context.contentVersion,
      chapterNumber: context.chapterNumber,
      options: context.options,
      optionsFingerprint: context.optionsFingerprint,
      processorVersion: context.processorVersion,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.mongo.artifacts.insertOne(artifact);
      return artifact;
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
      const existing = await this.mongo.artifacts.findOne({ cacheKey: artifact.cacheKey });
      if (!existing) throw error;
      if (this.artifactMatchesContext(existing, context) && await this.isUsableArtifact(existing)) {
        return existing;
      }
      await this.mongo.artifacts.updateOne(
        { _id: existing._id },
        {
          $set: {
            mediaId: artifact.mediaId,
            fileId: artifact.fileId,
            mimeType: artifact.mimeType,
            byteLength: artifact.byteLength,
            provenance: artifact.provenance,
            options: artifact.options,
            optionsFingerprint: artifact.optionsFingerprint,
            processorVersion: artifact.processorVersion,
            contentVersion: artifact.contentVersion,
            chapterNumber: artifact.chapterNumber,
            updatedAt: now,
          },
        },
      );
      return { ...existing, ...artifact, _id: existing._id, createdAt: existing.createdAt };
    }
  }

  private async uploadAudioStaging(
    requestId: string,
    task: ResultTask,
    userId: string,
    bytes: Buffer,
  ): Promise<StoredAudio> {
    const mediaId = randomUUID();
    const fileId = new ObjectId();
    const bucket = this.mongo.mediaBucket();
    const upload = bucket.openUploadStreamWithId(fileId, `${requestId}-${task}.wav`, {
      metadata: {
        status: "staging",
        requestId,
        userId,
        task,
        mediaId,
        mimeType: "audio/wav",
        byteLength: bytes.length,
        createdAt: new Date(),
      },
    });
    await new Promise<void>((resolve, reject) => {
      upload.once("error", reject);
      upload.once("finish", () => resolve());
      upload.end(bytes);
    });

    try {
      const files = this.mongo.db.collection("media.files");
      const stored = await files.findOne({ _id: fileId });
      if (
        !stored
        || stored.length !== bytes.length
        || (stored.metadata as { status?: unknown } | undefined)?.status !== "staging"
      ) {
        throw new ServiceUnavailableException("Audio staging validation failed");
      }
      await files.updateOne(
        { _id: fileId, "metadata.status": "staging" },
        {
          $set: {
            "metadata.status": "validated",
            "metadata.validatedAt": new Date(),
          },
        },
      );
      return {
        mediaId,
        fileId,
        mimeType: "audio/wav",
        byteLength: bytes.length,
      };
    } catch (error) {
      await this.deleteFileQuietly(fileId);
      throw error;
    }
  }

  private async deleteFileQuietly(fileId: ObjectId): Promise<void> {
    try {
      await this.mongo.mediaBucket().delete(fileId);
    } catch {
      // Best-effort cleanup of a staging file.
    }
  }

  private async internalView(result: ResultDocument): Promise<Record<string, unknown>> {
    const view = await this.resultPayload(result);
    return {
      ...view,
      userId: result.userId,
      bookId: result.bookId,
      chapterNumber: result.chapterNumber,
      options: result.options,
      processorVersion: result.processorVersion,
    };
  }

  private async publicView(result: ResultDocument): Promise<Record<string, unknown>> {
    return this.resultPayload(result);
  }

  private async resultPayload(result: ResultDocument): Promise<Record<string, unknown>> {
    const base: Record<string, unknown> = {
      resultId: result._id,
      requestId: result.requestId,
      task: result.task,
      kind: result.kind,
      createdAt: result.createdAt,
      updatedAt: result.updatedAt,
    };
    if (result.kind === "summary") {
      let text = result.text;
      if (text === undefined && result.artifactId) {
        const artifact = await this.mongo.artifacts.findOne({ _id: result.artifactId });
        if (!artifact || typeof artifact.text !== "string") {
          throw new NotFoundException("Result not found");
        }
        text = artifact.text;
      }
      if (typeof text !== "string") throw new NotFoundException("Result not found");
      return { ...base, text };
    }
    if (!result.mediaId) throw new NotFoundException("Result not found");
    return {
      ...base,
      mediaId: result.mediaId,
      mediaUrl: `/api/v1/medias/${result.mediaId}`,
      mimeType: result.mimeType ?? "audio/wav",
      byteLength: result.byteLength,
    };
  }

  private requireUuid(value: unknown): string {
    if (
      typeof value !== "string"
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ) {
      throw new NotFoundException("Result not found");
    }
    return value.toLowerCase();
  }

  private requireTask(value: unknown): ResultTask {
    if (
      typeof value !== "string"
      || !["summary", "audio", "translation", "reading_sheet", "flashcards", "concepts"].includes(value)
    ) {
      throw new NotFoundException("Result not found");
    }
    return value as ResultTask;
  }
}
