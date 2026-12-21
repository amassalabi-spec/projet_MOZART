import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Put,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request, Response } from "express";
import { ContentService } from "./content.service";
import { ResultsService } from "./results.service";
import {
  GatewayIdentityGuard,
  InternalServiceGuard,
  MozartRequest,
  WorkerIdentityGuard,
  requireUserId,
} from "./identity.guards";
import { MAX_PRIVATE_IMPORT_BYTES } from "./content-validation";
import { parseRangeHeader } from "./result-validation";

@Controller("api/v1")
@UseGuards(GatewayIdentityGuard)
export class ContentController {
  constructor(private readonly content: ContentService) {}

  @Post("bibliotheque/imports")
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_PRIVATE_IMPORT_BYTES } }))
  async requestPrivateImport(
    @Req() request: MozartRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Record<string, unknown>> {
    if (!file) throw new BadRequestException("A .txt file is required");
    const accepted = await this.content.requestPrivateImport(
      {
        userId: requireUserId(request),
        idempotencyKey,
        requestId: request.requestId!,
      },
      file.originalname,
      file.buffer,
    );
    response.setHeader("Location", accepted.location);
    return {
      importId: accepted.importId,
      bookId: accepted.bookId,
      status: accepted.status,
    };
  }

  @Post("sources/:sourceId/oeuvres/:sourceWorkId/imports")
  @HttpCode(HttpStatus.ACCEPTED)
  async requestSourceImport(
    @Req() request: MozartRequest,
    @Param("sourceId") sourceId: string,
    @Param("sourceWorkId") sourceWorkId: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Record<string, unknown>> {
    const accepted = await this.content.requestSourceImport(
      {
        userId: requireUserId(request),
        idempotencyKey,
        requestId: request.requestId!,
      },
      sourceId,
      sourceWorkId,
    );
    response.setHeader("Location", accepted.location);
    return {
      importId: accepted.importId,
      bookId: accepted.bookId,
      status: accepted.status,
    };
  }

  @Get("imports/:importId")
  async getImportStatus(
    @Req() request: MozartRequest,
    @Param("importId") importId: string,
  ): Promise<Record<string, unknown>> {
    return this.content.getImportStatus(importId, requireUserId(request));
  }

  @Get("bibliotheque")
  async listPrivateBooks(@Req() request: MozartRequest): Promise<Record<string, unknown>[]> {
    return this.content.listPrivateBooks(requireUserId(request));
  }

  @Get("bibliotheque/:bookId")
  async getPrivateBook(
    @Req() request: MozartRequest,
    @Param("bookId") bookId: string,
  ): Promise<Record<string, unknown>> {
    return this.content.getPrivateBook(bookId, requireUserId(request));
  }

  @Get("livres/:bookId/chapitres")
  async getChapters(
    @Req() request: MozartRequest,
    @Param("bookId") bookId: string,
  ): Promise<Record<string, unknown>[]> {
    return this.content.getChapters(bookId, request.userId);
  }

  @Get("livres/:bookId/chapitres/:chapterNumber")
  async getChapter(
    @Req() request: MozartRequest,
    @Param("bookId") bookId: string,
    @Param("chapterNumber") chapterNumber: string,
  ): Promise<Record<string, unknown>> {
    const number = Number(chapterNumber);
    if (!Number.isSafeInteger(number) || number < 1) {
      throw new BadRequestException("chapterNumber must be a positive integer");
    }
    return this.content.getChapter(bookId, number, request.userId);
  }
}

@Controller("internal/books")
@UseGuards(InternalServiceGuard)
export class InternalBooksController {
  constructor(private readonly content: ContentService) {}

  @Get(":bookId/chapters/:chapterNumber")
  async getChapter(
    @Req() request: MozartRequest,
    @Param("bookId") bookId: string,
    @Param("chapterNumber") chapterNumber: string,
  ): Promise<Record<string, unknown>> {
    const number = Number(chapterNumber);
    if (!Number.isSafeInteger(number) || number < 1) {
      throw new BadRequestException("chapterNumber must be a positive integer");
    }
    return this.content.getChapter(bookId, number, request.userId);
  }
}

@Controller("api/v1")
@UseGuards(GatewayIdentityGuard)
export class ResultMediaController {
  constructor(private readonly results: ResultsService) {}

  @Get("resultats/:resultId")
  async getResult(
    @Req() request: MozartRequest,
    @Param("resultId") resultId: string,
  ): Promise<Record<string, unknown>> {
    return this.results.getPublicResult(resultId, requireUserId(request));
  }

  @Get("medias/:mediaId")
  async getMedia(
    @Req() request: MozartRequest,
    @Param("mediaId") mediaId: string,
    @Headers("range") rangeHeader: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const media = await this.results.getOwnedMedia(mediaId, requireUserId(request));
    const range = parseRangeHeader(rangeHeader, media.totalBytes);
    response.setHeader("Accept-Ranges", "bytes");
    if (range === "invalid") {
      response.setHeader("Content-Range", `bytes */${media.totalBytes}`);
      throw new HttpException(
        "Requested range is not satisfiable",
        HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
      );
    }
    if (range) {
      const length = range.end - range.start + 1;
      response.status(HttpStatus.PARTIAL_CONTENT);
      response.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${media.totalBytes}`);
      response.setHeader("Content-Length", String(length));
    } else {
      response.status(HttpStatus.OK);
      response.setHeader("Content-Length", String(media.totalBytes));
    }
    response.setHeader("Content-Type", media.mimeType);
    response.setHeader("Content-Disposition", 'inline; filename="audio.wav"');
    const stream = this.results.openMediaStream(media.fileId, range ?? undefined);
    stream.once("error", () => {
      if (!response.headersSent) {
        response.status(HttpStatus.NOT_FOUND).end();
      } else {
        response.destroy();
      }
    });
    stream.pipe(response);
  }
}

@Controller("internal/results")
@UseGuards(InternalServiceGuard)
export class InternalResultsController {
  constructor(private readonly results: ResultsService) {}

  @Post("cache/resolve")
  @HttpCode(HttpStatus.OK)
  async resolveCache(@Body() body: unknown): Promise<Record<string, unknown>> {
    return this.results.resolveCache(body);
  }

  @Put(":requestId/:task")
  @HttpCode(HttpStatus.OK)
  async storeResult(
    @Param("requestId") requestId: string,
    @Param("task") task: string,
    @Body() body: unknown,
  ): Promise<Record<string, unknown>> {
    return this.results.storeResult(requestId, task, body);
  }

  @Get(":requestId/:task")
  async getResult(
    @Param("requestId") requestId: string,
    @Param("task") task: string,
  ): Promise<Record<string, unknown>> {
    return this.results.getInternalResult(requestId, task);
  }
}

@Controller("internal/imports")
@UseGuards(WorkerIdentityGuard)
export class InternalImportController {
  constructor(private readonly content: ContentService) {}

  @Post(":importId/start")
  @HttpCode(HttpStatus.OK)
  async markImportProcessing(
    @Param("importId") importId: string,
  ): Promise<Record<string, unknown>> {
    return this.content.markImportProcessing(importId);
  }

  @Get(":importId/content")
  async getImportContent(
    @Param("importId") importId: string,
  ): Promise<Record<string, unknown>> {
    return this.content.getInternalImportContent(importId);
  }

  @Post(":importId/complete")
  @HttpCode(HttpStatus.OK)
  async completeImport(
    @Param("importId") importId: string,
    @Req() request: Request,
  ): Promise<Record<string, unknown>> {
    const body = request.body as { title?: unknown; chapters?: unknown } | undefined;
    return this.content.completeImport(importId, body?.title, body?.chapters);
  }

  @Post(":importId/fail")
  @HttpCode(HttpStatus.OK)
  async failImport(
    @Param("importId") importId: string,
    @Req() request: Request,
  ): Promise<Record<string, unknown>> {
    const body = request.body as { errorCode?: unknown } | undefined;
    return this.content.failImport(importId, body?.errorCode);
  }
}
