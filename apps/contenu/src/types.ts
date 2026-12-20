import type { Binary, Document } from "mongodb";

export type ImportKind = "private" | "source";
export type ImportStatus = "pending" | "processing" | "completed" | "failed";
export type BookVisibility = "private" | "public";

export interface ImportDocument extends Document {
  _id: string;
  kind: ImportKind;
  status: ImportStatus;
  userId: string;
  bookId: string;
  idempotencyKey?: string;
  requestFingerprint: string;
  sourceId?: string;
  sourceWorkId?: string;
  licenseId?: string;
  attribution?: string;
  contentRef?: string;
  correlationId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface BookDocument extends Document {
  _id: string;
  visibility: BookVisibility;
  ownerUserId?: string;
  title: string;
  sourceId?: string;
  sourceWorkId?: string;
  licenseId?: string;
  attribution?: string;
  contentVersion: number;
  chapterCount: number;
  createdAt: Date;
}

export interface ChapterDocument extends Document {
  _id: string;
  bookId: string;
  chapterNumber: number;
  title: string;
  text: string;
  createdAt: Date;
}

export interface StagedContentDocument extends Document {
  _id: string;
  importId: string;
  userId: string;
  fileName: string;
  content: Binary;
  createdAt: Date;
}

export interface OutboxDocument extends Document {
  _id: string;
  topic: string;
  key: string;
  event: Record<string, unknown>;
  createdAt: Date;
  publishedAt?: Date;
}

export interface ChapterInput {
  chapterNumber: number;
  title: string;
  text: string;
}

export interface SourceEligibility {
  publishable: boolean;
  processable: boolean;
  shareable: boolean;
  licenseId: string;
  attribution?: string;
}

export interface SourceEligibilityProvider {
  requirePublishable(sourceId: string, sourceWorkId: string): Promise<SourceEligibility>;
}
