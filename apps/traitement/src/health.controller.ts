import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { WorkerConfig } from "./config";
import { WorkerRuntime } from "./runtime";
import { WORKER_CONFIG } from "./tokens";

@Controller("sante")
export class HealthController {
  constructor(
    private readonly runtime: WorkerRuntime,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {}

  @Get("vivant")
  live(): Record<string, string> {
    return { status: "ok" };
  }

  @Get("pret")
  async ready(): Promise<Record<string, string>> {
    if (!this.runtime.isReady()) {
      throw new ServiceUnavailableException("Kafka consumer is not ready");
    }
    try {
      const response = await fetch(`${this.config.contentInternalUrl}/sante/pret`, {
        signal: AbortSignal.timeout(Math.min(this.config.contentTimeoutMs, 2000)),
      });
      if (!response.ok) throw new Error("Content health check failed");
    } catch {
      throw new ServiceUnavailableException("Content service is not ready");
    }
    return { status: "ok" };
  }
}
