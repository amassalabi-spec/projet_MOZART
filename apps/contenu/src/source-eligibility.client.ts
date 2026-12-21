import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import type { SourceEligibility, SourceEligibilityProvider } from "./types";

function configuredSources(): Set<string> {
  return new Set(
    (process.env.ALLOWED_SOURCE_IDS ?? "")
      .split(",")
      .map((source) => source.trim())
      .filter(Boolean),
  );
}

@Injectable()
export class SourceEligibilityClient implements SourceEligibilityProvider {
  async requirePublishable(sourceId: string, sourceWorkId: string): Promise<SourceEligibility> {
    if (!configuredSources().has(sourceId)) {
      throw new NotFoundException("Configured source or work not found");
    }

    const eligibility = await this.fetchEligibility(sourceId, sourceWorkId);
    if (!eligibility.publishable || !eligibility.processable) {
      throw new UnprocessableEntityException("Source or license is not authorized for publication");
    }
    return eligibility;
  }

  async checkShareable(
    sourceId: string,
    sourceWorkId: string,
  ): Promise<SourceEligibility | null> {
    if (!configuredSources().has(sourceId)) return null;
    try {
      const eligibility = await this.fetchEligibility(sourceId, sourceWorkId);
      return eligibility.shareable ? eligibility : null;
    } catch {
      // An unavailable, unknown or invalid authorization never enables sharing.
      return null;
    }
  }

  private async fetchEligibility(
    sourceId: string,
    sourceWorkId: string,
  ): Promise<SourceEligibility> {
    const catalogUrl = process.env.CATALOG_INTERNAL_URL;
    const serviceToken = process.env.CATALOG_SERVICE_TOKEN;
    if (!catalogUrl || !serviceToken) {
      throw new ServiceUnavailableException("Catalog eligibility is not configured");
    }

    const endpoint = new URL(
      `/internal/sources/${encodeURIComponent(sourceId)}/works/${encodeURIComponent(sourceWorkId)}/eligibility`,
      catalogUrl,
    );

    let response: Response;
    try {
      response = await fetch(endpoint, {
        headers: { "x-service-token": serviceToken },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ServiceUnavailableException("Catalog eligibility could not be verified");
    }

    if (response.status === 404) {
      throw new NotFoundException("Configured source or work not found");
    }
    if (!response.ok) {
      throw new ServiceUnavailableException("Catalog eligibility could not be verified");
    }

    let eligibility: SourceEligibility;
    try {
      const body: unknown = await response.json();
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        throw new TypeError("Eligibility response must be an object");
      }
      eligibility = body as SourceEligibility;
    } catch {
      throw new ServiceUnavailableException("Catalog returned an invalid eligibility response");
    }

    if (
      typeof eligibility.publishable !== "boolean"
      || typeof eligibility.processable !== "boolean"
      || typeof eligibility.shareable !== "boolean"
      || typeof eligibility.licenseId !== "string"
      || eligibility.licenseId.trim().length === 0
      || eligibility.licenseId.length > 200
      || /[\u0000-\u001f]/.test(eligibility.licenseId)
      || (eligibility.attribution !== undefined && typeof eligibility.attribution !== "string")
      || (eligibility.attribution !== undefined && eligibility.attribution.length > 1000)
    ) {
      throw new ServiceUnavailableException("Catalog returned an invalid eligibility response");
    }
    return eligibility;
  }
}
