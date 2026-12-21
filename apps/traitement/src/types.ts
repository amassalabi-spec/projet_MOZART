export type ResultTask =
  | "summary"
  | "audio"
  | "translation"
  | "reading_sheet"
  | "flashcards"
  | "concepts";

export interface ChapterContent {
  bookId: string;
  chapterNumber: number;
  title: string;
  text: string;
}

export interface ResolveResultInput {
  requestId: string;
  userId: string;
  bookId: string;
  chapterNumber: number;
  task: ResultTask;
  options: Record<string, unknown>;
  processorVersion: string;
}

export interface StoreResultInput {
  userId: string;
  bookId: string;
  chapterNumber: number;
  kind: ResultTask;
  options: Record<string, unknown>;
  processorVersion: string;
  text?: string;
  audioBase64?: string;
  mimeType?: string;
}

export interface ImportContent {
  importId: string;
  userId: string;
  fileName: string;
  content: string;
}

export interface SourceChapter {
  chapterNumber: number;
  title: string;
  text: string;
}

export interface SourceWork {
  title: string;
  chapters: SourceChapter[];
}
