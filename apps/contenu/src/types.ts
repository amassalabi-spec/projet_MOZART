import type { Binary, Document, ObjectId } from "mongodb";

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
  checkShareable?(sourceId: string, sourceWorkId: string): Promise<SourceEligibility | null>;
}

export type ResultTask =
  | "summary"
  | "audio"
  | "translation"
  | "reading_sheet"
  | "flashcards"
  | "concepts";

export interface ResultProvenance {
  sourceId: string;
  sourceWorkId: string;
  licenseId: string;
  attribution?: string;
}

export interface ResultContextDocument extends Document {
  _id: string;
  requestId: string;
  task: ResultTask;
  userId: string;
  bookId: string;
  chapterNumber: number;
  contentVersion: number;
  options: Record<string, unknown>;
  optionsFingerprint: string;
  processorVersion: string;
  shareable: boolean;
  cacheKey?: string;
  provenance?: ResultProvenance;
  createdAt: Date;
  updatedAt: Date;
}

export interface ArtifactDocument extends Document {
  _id: string;
  cacheKey: string;
  task: ResultTask;
  kind: ResultTask;
  text?: string;
  mediaId?: string;
  fileId?: ObjectId;
  mimeType?: string;
  byteLength?: number;
  provenance: ResultProvenance;
  contentVersion: number;
  chapterNumber: number;
  options: Record<string, unknown>;
  optionsFingerprint: string;
  processorVersion: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ResultDocument extends Document {
  _id: string;
  requestId: string;
  task: ResultTask;
  userId: string;
  bookId: string;
  chapterNumber: number;
  contentVersion: number;
  kind: ResultTask;
  options: Record<string, unknown>;
  processorVersion: string;
  shareable: boolean;
  artifactId?: string;
  text?: string;
  mediaId?: string;
  fileId?: ObjectId;
  mimeType?: string;
  byteLength?: number;
  createdAt: Date;
  updatedAt: Date;
}
