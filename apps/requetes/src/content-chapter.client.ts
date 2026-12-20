import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { getContentTimeoutMs } from "./config";

@Injectable()
export class ContentChapterClient {
  async requireAccess(
    bookId: string,
    chapterNumber: number,
    userId: string,
    requestId: string,
  ): Promise<void> {
    const baseUrl = process.env.CONTENT_INTERNAL_URL?.trim();
    const serviceToken = (
      process.env.CONTENT_SERVICE_TOKEN ?? process.env.REQUESTS_SERVICE_TOKEN
    )?.trim();
    if (!baseUrl || !serviceToken) {
      throw new ServiceUnavailableException(
        "Content chapter verification is not configured",
      );
    }

    const endpoint = new URL(
      `/internal/books/${encodeURIComponent(bookId)}/chapters/${chapterNumber}`,
      baseUrl,
    );

    let response: Response;
    try {
      response = await fetch(endpoint, {
        headers: {
          "x-service-token": serviceToken,
          "x-user-id": userId,
          "x-request-id": requestId,
        },
        signal: AbortSignal.timeout(getContentTimeoutMs()),
      });
    } catch {
      throw new ServiceUnavailableException(
        "Content chapter access could not be verified",
      );
    }

    if (response.status === 404) {
      throw new NotFoundException("Book or chapter not found");
    }
    if (!response.ok) {
      throw new ServiceUnavailableException(
        "Content chapter access could not be verified",
      );
    }

    try {
      const body: unknown = await response.json();
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new TypeError("Chapter response must be an object");
      }
    } catch {
      throw new ServiceUnavailableException(
        "Content returned an invalid chapter response",
      );
    }
  }
}
