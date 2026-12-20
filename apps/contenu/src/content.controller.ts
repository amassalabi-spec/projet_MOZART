import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request, Response } from "express";
import { ContentService } from "./content.service";
import {
  GatewayIdentityGuard,
  InternalServiceGuard,
  MozartRequest,
  WorkerIdentityGuard,
  requireUserId,
} from "./identity.guards";
import { MAX_PRIVATE_IMPORT_BYTES } from "./content-validation";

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
