import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { MongoService } from "./mongo.service";

@Controller("sante")
export class HealthController {
  constructor(private readonly mongo: MongoService) {}

  @Get("vivant")
  live(): Record<string, string> {
    return { status: "ok" };
  }

  @Get("pret")
  async ready(): Promise<Record<string, string>> {
    try {
      await this.mongo.db.command({ ping: 1 });
    } catch {
      throw new ServiceUnavailableException("MongoDB is not ready");
    }
    return { status: "ok" };
  }
}
