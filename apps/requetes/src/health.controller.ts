import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { DatabaseService } from "./database/database.service";

@Controller("sante")
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Get("vivant")
  live(): Record<string, string> {
    return { status: "ok" };
  }

  @Get("pret")
  async ready(): Promise<Record<string, string>> {
    try {
      await this.database.ping();
    } catch {
      throw new ServiceUnavailableException("PostgreSQL is not ready");
    }
    return { status: "ok" };
  }
}
