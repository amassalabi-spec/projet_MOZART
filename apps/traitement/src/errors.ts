export class ProcessingError extends Error {
  constructor(
    public readonly errorCode: string,
    message: string,
    public readonly transient: boolean,
  ) {
    super(message);
    this.name = "ProcessingError";
  }
}

export function permanentError(errorCode: string, message: string): ProcessingError {
  return new ProcessingError(errorCode, message, false);
}

export function transientError(errorCode: string, message: string): ProcessingError {
  return new ProcessingError(errorCode, message, true);
}

export function toProcessingError(error: unknown): ProcessingError {
  if (error instanceof ProcessingError) return error;
  const message = error instanceof Error ? error.message : "Unexpected processing failure";
  return new ProcessingError("INTERNAL_ERROR", message, true);
}

export function sanitizeErrorMessage(message: string): string {
  return message
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500) || "Processing failed";
}
