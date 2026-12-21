import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  type ClientSession,
  type Collection,
  type Db,
  GridFSBucket,
  MongoClient,
} from "mongodb";
import type {
  ArtifactDocument,
  BookDocument,
  ChapterDocument,
  ImportDocument,
  OutboxDocument,
  ResultContextDocument,
  ResultDocument,
  StagedContentDocument,
} from "./types";

@Injectable()
export class MongoService implements OnModuleInit, OnModuleDestroy {
  private client?: MongoClient;
  private database?: Db;

  get db(): Db {
    if (!this.database) {
      throw new ServiceUnavailableException("MongoDB is not ready");
    }
    return this.database;
  }

  get imports(): Collection<ImportDocument> {
    return this.db.collection<ImportDocument>("imports");
  }

  get books(): Collection<BookDocument> {
    return this.db.collection<BookDocument>("books");
  }

  get chapters(): Collection<ChapterDocument> {
    return this.db.collection<ChapterDocument>("chapters");
  }

  get stagedContent(): Collection<StagedContentDocument> {
    return this.db.collection<StagedContentDocument>("staged_content");
  }

  get outbox(): Collection<OutboxDocument> {
    return this.db.collection<OutboxDocument>("outbox_events");
  }

  get resultContexts(): Collection<ResultContextDocument> {
    return this.db.collection<ResultContextDocument>("result_contexts");
  }

  get artifacts(): Collection<ArtifactDocument> {
    return this.db.collection<ArtifactDocument>("artifacts");
  }

  get results(): Collection<ResultDocument> {
    return this.db.collection<ResultDocument>("results");
  }

  mediaBucket(): GridFSBucket {
    return new GridFSBucket(this.db, { bucketName: "media" });
  }

  async onModuleInit(): Promise<void> {
    const uri = process.env.MONGO_CONTENT_URI;
    if (!uri) {
      throw new Error("MONGO_CONTENT_URI must be configured");
    }

    this.client = new MongoClient(uri, {
      appName: "mozart-contenu",
      connectTimeoutMS: 5000,
      serverSelectionTimeoutMS: 5000,
    });
    await this.client.connect();
    this.database = this.client.db(process.env.MONGO_CONTENT_DATABASE ?? "contenu");
    const topology = await this.database.admin().command({ hello: 1 });
    if (typeof topology.setName !== "string" || !topology.setName) {
      throw new Error("MongoDB must run as a replica set");
    }
    await this.createIndexes();
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.close();
  }

  async withTransaction<T>(
    operation: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    if (!this.client) {
      throw new ServiceUnavailableException("MongoDB is not ready");
    }

    const session = this.client.startSession();
    let result: T;
    try {
      await session.withTransaction(async () => {
        result = await operation(session);
      }, {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
      });
      return result!;
    } finally {
      await session.endSession();
    }
  }

  private async createIndexes(): Promise<void> {
    await Promise.all([
      this.imports.createIndex(
        { userId: 1, idempotencyKey: 1 },
        {
          name: "imports_owner_idempotency_unique",
          unique: true,
          partialFilterExpression: { idempotencyKey: { $type: "string" } },
        },
      ),
      this.imports.createIndex({ userId: 1, createdAt: -1 }, { name: "imports_owner_created" }),
      this.books.createIndex(
        { sourceId: 1, sourceWorkId: 1 },
        {
          name: "books_source_work_unique",
          unique: true,
          partialFilterExpression: { visibility: "public" },
        },
      ),
      this.books.createIndex({ ownerUserId: 1, createdAt: -1 }, { name: "books_owner_created" }),
      this.chapters.createIndex(
        { bookId: 1, chapterNumber: 1 },
        { name: "chapters_book_number_unique", unique: true },
      ),
      this.outbox.createIndex({ publishedAt: 1, createdAt: 1 }, { name: "outbox_pending" }),
      this.resultContexts.createIndex(
        { requestId: 1, task: 1 },
        { name: "result_contexts_request_task_unique", unique: true },
      ),
      this.artifacts.createIndex(
        { cacheKey: 1 },
        { name: "artifacts_cache_key_unique", unique: true },
      ),
      this.artifacts.createIndex({ mediaId: 1 }, { name: "artifacts_media" }),
      this.results.createIndex(
        { requestId: 1, task: 1 },
        { name: "results_request_task_unique", unique: true },
      ),
      this.results.createIndex({ mediaId: 1, userId: 1 }, { name: "results_media_owner" }),
      this.results.createIndex({ userId: 1, createdAt: -1 }, { name: "results_owner_created" }),
    ]);
  }
}
