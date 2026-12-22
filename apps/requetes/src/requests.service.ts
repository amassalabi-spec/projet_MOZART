import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { ContentChapterClient } from "./content-chapter.client";
import { DatabaseService } from "./database/database.service";
import { isValidUuid } from "./identity.guards";
import {
  fingerprintRequest,
  validateCreateRequest,
  validateIdempotencyKey,
  validateStatusChangeInput,
  type CreateRequestInput,
  type RequestStatus,
  type TaskStatus,
  type TaskType,
} from "./request-validation";

interface RequestRow {
  id: string;
  user_id: string;
  book_id: string;
  chapter_number: number;
  status: RequestStatus;
  options: Record<string, unknown>;
  idempotency_key: string;
  request_fingerprint: string;
  correlation_id: string;
  created_at: Date;
  updated_at: Date;
}

interface TaskRow {
  request_id: string;
  task: TaskType;
  status: TaskStatus;
  position: number;
  options: Record<string, unknown>;
  result_id: string | null;
  error_code: string | null;
  created_at: Date;
  updated_at: Date;
}

type QueryExecutor = Pick<Pool | PoolClient, "query">;

export interface AcceptedRequestView {
  requestId: string;
  status: RequestStatus;
  outputs: { type: TaskType; status: TaskStatus }[];
}

export interface RequestView {
  requestId: string;
  bookId: string;
  chapterNumber: number;
  status: RequestStatus;
  options: Record<string, unknown>;
  outputs: {
    type: TaskType;
    status: TaskStatus;
    resultId?: string;
    errorCode?: string;
  }[];
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatedRequestResult {
  request: AcceptedRequestView;
  location: string;
}

const TERMINAL_REQUEST_STATUSES: RequestStatus[] = [
  "completed",
  "partial",
  "failed",
];

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object"
    && error !== null
    && "code" in error
    && (error as { code?: unknown }).code === "23505"
  );
}

function aggregateRequestStatus(statuses: TaskStatus[]): RequestStatus {
  if (statuses.length === 0) {
    return "pending";
  }
  const allTerminal = statuses.every(
    (status) => status === "completed" || status === "failed",
  );
  if (allTerminal) {
    const completed = statuses.filter((status) => status === "completed").length;
    if (completed === statuses.length) return "completed";
    if (completed === 0) return "failed";
    return "partial";
  }
  if (statuses.some((status) => status !== "pending")) {
    return "in_progress";
  }
  return "pending";
}

@Injectable()
export class RequestsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly content: ContentChapterClient,
  ) {}

  async createRequest(
    request: { userId: string; idempotencyKeyHeader?: string; requestId: string },
    body: unknown,
  ): Promise<CreatedRequestResult> {
    const input = validateCreateRequest(body);
    const idempotencyKey = validateIdempotencyKey(request.idempotencyKeyHeader);
    const requestFingerprint = fingerprintRequest(input);

    const existing = await this.findByOwnerAndKey(
      this.database.db,
      request.userId,
      idempotencyKey,
    );
    if (existing) {
      this.assertSameRequest(existing.request, requestFingerprint);
      return this.acceptedResult(existing.request, existing.tasks);
    }

    // Un rejeu doit retrouver la demande acceptée avant la désactivation de l'audio.
    if (input.outputs.includes("audio") && !/^(true|1|yes|on)$/i.test(process.env.AUDIO_ENABLED?.trim() ?? "")) {
      throw new BadRequestException("Audio is disabled");
    }
    const correlationId = isValidUuid(request.requestId)
      ? request.requestId
      : randomUUID();
    await this.content.requireAccess(
      input.bookId,
      input.chapterNumber,
      request.userId,
      correlationId,
    );

    const requestId = randomUUID();
    const now = new Date();
    const events = input.outputs.map((task) =>
      this.createSubmittedEvent({
        requestId,
        userId: request.userId,
        bookId: input.bookId,
        chapterNumber: input.chapterNumber,
        task,
        options: input.options,
        correlationId,
        time: now,
      }),
    );

    try {
      await this.database.withTransaction(async (client) => {
        await client.query(
          `INSERT INTO requests (
             id, user_id, book_id, chapter_number, status, options,
             idempotency_key, request_fingerprint, correlation_id,
             created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, 'pending', $5::jsonb, $6, $7, $8, $9, $9)`,
          [
            requestId,
            request.userId,
            input.bookId,
            input.chapterNumber,
            JSON.stringify(input.options),
            idempotencyKey,
            requestFingerprint,
            correlationId,
            now,
          ],
        );

        for (const [index, task] of input.outputs.entries()) {
          await client.query(
            `INSERT INTO request_tasks (
               request_id, task, status, position, options, created_at, updated_at
             )
             VALUES ($1, $2, 'pending', $3, $4::jsonb, $5, $5)`,
            [requestId, task, index, JSON.stringify(input.options), now],
          );
        }

        for (const event of events) {
          await client.query(
            `INSERT INTO outbox_events (
               id, topic, message_key, event, created_at
             )
             VALUES ($1, $2, $3, $4::jsonb, $5)`,
            [
              event.id,
              "mozart.requetes.soumises",
              requestId,
              JSON.stringify(event),
              now,
            ],
          );
        }
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const winner = await this.findByOwnerAndKey(
          this.database.db,
          request.userId,
          idempotencyKey,
        );
        if (winner) {
          this.assertSameRequest(winner.request, requestFingerprint);
          return this.acceptedResult(winner.request, winner.tasks);
        }
      }
      throw error;
    }

    const accepted = await this.findByOwnerAndKey(
      this.database.db,
      request.userId,
      idempotencyKey,
    );
    if (!accepted) {
      throw new Error("Created request could not be reloaded");
    }
    return this.acceptedResult(accepted.request, accepted.tasks);
  }

  async listRequests(userId: string): Promise<RequestView[]> {
    const requests = await this.database.query<RequestRow>(
      `SELECT id, user_id, book_id, chapter_number, status, options,
              idempotency_key, request_fingerprint, correlation_id,
              created_at, updated_at
       FROM requests
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC`,
      [userId],
    );
    if (requests.rows.length === 0) {
      return [];
    }
    const taskRows = await this.database.query<TaskRow>(
      `SELECT request_id, task, status, position, options, result_id,
              error_code, created_at, updated_at
       FROM request_tasks
       WHERE request_id = ANY($1::uuid[])
       ORDER BY request_id, position`,
      [requests.rows.map((row) => row.id)],
    );
    const tasksByRequest = new Map<string, TaskRow[]>();
    for (const task of taskRows.rows) {
      const list = tasksByRequest.get(task.request_id) ?? [];
      list.push(task);
      tasksByRequest.set(task.request_id, list);
    }
    return requests.rows.map((request) =>
      this.toRequestView(request, tasksByRequest.get(request.id) ?? []),
    );
  }

  async getRequest(requestId: string, userId: string): Promise<RequestView> {
    if (!isValidUuid(requestId)) {
      throw new NotFoundException("Request not found");
    }
    const request = await this.database.query<RequestRow>(
      `SELECT id, user_id, book_id, chapter_number, status, options,
              idempotency_key, request_fingerprint, correlation_id,
              created_at, updated_at
       FROM requests
       WHERE id = $1 AND user_id = $2`,
      [requestId, userId],
    );
    if (request.rows.length === 0) {
      throw new NotFoundException("Request not found");
    }
    const tasks = await this.database.query<TaskRow>(
      `SELECT request_id, task, status, position, options, result_id,
              error_code, created_at, updated_at
       FROM request_tasks
       WHERE request_id = $1
       ORDER BY position`,
      [requestId],
    );
    return this.toRequestView(request.rows[0], tasks.rows);
  }

  async applyTaskStatusChange(rawInput: unknown): Promise<RequestView | null> {
    const input = validateStatusChangeInput(rawInput);
    return this.database.withTransaction(async (client) => {
      const requestResult = await client.query<RequestRow>(
        `SELECT id, user_id, book_id, chapter_number, status, options,
                idempotency_key, request_fingerprint, correlation_id,
                created_at, updated_at
         FROM requests
         WHERE id = $1
         FOR UPDATE`,
        [input.requestId],
      );
      if (requestResult.rows.length === 0) {
        return null;
      }
      const request = requestResult.rows[0];

      const taskResult = await client.query<TaskRow>(
        `SELECT request_id, task, status, position, options, result_id,
                error_code, created_at, updated_at
         FROM request_tasks
         WHERE request_id = $1 AND task = $2
         FOR UPDATE`,
        [input.requestId, input.task],
      );
      if (taskResult.rows.length === 0) {
        return null;
      }
      const task = taskResult.rows[0];
      const now = new Date();
      let taskChanged = false;

      if (task.status !== "completed" && task.status !== "failed") {
        if (input.status === "in_progress") {
          if (task.status === "pending") {
            await client.query(
              `UPDATE request_tasks
               SET status = 'in_progress', updated_at = $3
               WHERE request_id = $1 AND task = $2`,
              [input.requestId, input.task, now],
            );
            taskChanged = true;
          }
        } else if (input.status === "completed") {
          await client.query(
            `UPDATE request_tasks
             SET status = 'completed', result_id = $3, error_code = NULL, updated_at = $4
             WHERE request_id = $1 AND task = $2`,
            [input.requestId, input.task, input.resultId, now],
          );
          taskChanged = true;
        } else {
          await client.query(
            `UPDATE request_tasks
             SET status = 'failed', result_id = NULL, error_code = $3, updated_at = $4
             WHERE request_id = $1 AND task = $2`,
            [input.requestId, input.task, input.errorCode, now],
          );
          taskChanged = true;
        }
      }

      const allTasks = await client.query<{ status: TaskStatus }>(
        `SELECT status FROM request_tasks WHERE request_id = $1 ORDER BY position`,
        [input.requestId],
      );
      const computedStatus = aggregateRequestStatus(
        allTasks.rows.map((row) => row.status),
      );
      const nextRequestStatus = TERMINAL_REQUEST_STATUSES.includes(request.status)
        ? request.status
        : computedStatus;

      if (taskChanged || nextRequestStatus !== request.status) {
        await client.query(
          `UPDATE requests
           SET status = $2, updated_at = $3
           WHERE id = $1`,
          [input.requestId, nextRequestStatus, now],
        );
      }

      const refreshedRequest = await client.query<RequestRow>(
        `SELECT id, user_id, book_id, chapter_number, status, options,
                idempotency_key, request_fingerprint, correlation_id,
                created_at, updated_at
         FROM requests
         WHERE id = $1`,
        [input.requestId],
      );
      const refreshedTasks = await client.query<TaskRow>(
        `SELECT request_id, task, status, position, options, result_id,
                error_code, created_at, updated_at
         FROM request_tasks
         WHERE request_id = $1
         ORDER BY position`,
        [input.requestId],
      );
      return this.toRequestView(refreshedRequest.rows[0], refreshedTasks.rows);
    });
  }

  private async findByOwnerAndKey(
    executor: QueryExecutor,
    userId: string,
    idempotencyKey: string,
  ): Promise<{ request: RequestRow; tasks: TaskRow[] } | null> {
    const requestResult = await executor.query<RequestRow>(
      `SELECT id, user_id, book_id, chapter_number, status, options,
              idempotency_key, request_fingerprint, correlation_id,
              created_at, updated_at
       FROM requests
       WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, idempotencyKey],
    );
    if (requestResult.rows.length === 0) {
      return null;
    }
    const request = requestResult.rows[0];
    const tasks = await executor.query<TaskRow>(
      `SELECT request_id, task, status, position, options, result_id,
              error_code, created_at, updated_at
       FROM request_tasks
       WHERE request_id = $1
       ORDER BY position`,
      [request.id],
    );
    return { request, tasks: tasks.rows };
  }

  private assertSameRequest(request: RequestRow, fingerprint: string): void {
    if (request.request_fingerprint !== fingerprint) {
      throw new ConflictException(
        "Idempotency-Key was already used with different content",
      );
    }
  }

  private acceptedResult(
    request: RequestRow,
    tasks: TaskRow[],
  ): CreatedRequestResult {
    return {
      request: {
        requestId: request.id,
        status: request.status,
        outputs: tasks.map((task) => ({
          type: task.task,
          status: task.status,
        })),
      },
      location: `/api/v1/requetes/${request.id}`,
    };
  }

  private toRequestView(request: RequestRow, tasks: TaskRow[]): RequestView {
    return {
      requestId: request.id,
      bookId: request.book_id,
      chapterNumber: request.chapter_number,
      status: request.status,
      options: request.options,
      outputs: tasks.map((task) => ({
        type: task.task,
        status: task.status,
        ...(task.status === "completed" && task.result_id
          ? { resultId: task.result_id }
          : {}),
        ...(task.status === "failed" && task.error_code
          ? { errorCode: task.error_code }
          : {}),
      })),
      createdAt: request.created_at,
      updatedAt: request.updated_at,
    };
  }

  private createSubmittedEvent(input: {
    requestId: string;
    userId: string;
    bookId: string;
    chapterNumber: number;
    task: TaskType;
    options: Record<string, unknown>;
    correlationId: string;
    time: Date;
  }): Record<string, unknown> {
    return {
      id: randomUUID(),
      type: "requete.soumise",
      version: 1,
      source: "requetes",
      time: input.time.toISOString(),
      correlationId: input.correlationId,
      data: {
        requestId: input.requestId,
        userId: input.userId,
        bookId: input.bookId,
        chapterNumber: input.chapterNumber,
        task: input.task,
        options: input.options,
      },
    };
  }
}
