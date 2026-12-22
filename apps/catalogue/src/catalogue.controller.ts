import { Controller, Get, Headers, NotFoundException, Param, Query, UnauthorizedException } from "@nestjs/common";
import { CatalogueService } from "./catalogue.service";
import { Sources } from "./sources";

@Controller()
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService, private readonly sources: Sources) {}

  @Get("api/v1/livres")
  books(@Query() params: Record<string, unknown>) { return this.catalogue.books(params); }

  @Get("api/v1/livres/:id")
  book(@Param("id") id: string) { return this.catalogue.book(id); }

  @Get("api/v1/sources/oeuvres")
  works(@Query() params: Record<string, unknown>) { return this.catalogue.search(params); }

  @Get("internal/sources/:source/works/:work/eligibility")
  eligibility(@Param("source") source: string, @Param("work") work: string, @Headers("x-service-token") token?: string) {
    if (!token || token !== process.env.CATALOG_SERVICE_TOKEN) throw new UnauthorizedException();
    const item = this.sources.find(source, work);
    if (!item) throw new NotFoundException();
    const { licenseId, attribution, publishable, processable, shareable } = item;
    return { licenseId, attribution, publishable, processable, shareable };
  }

  @Get("sante/vivant")
  live() { return { status: "ok" }; }

  @Get("sante/pret")
  ready() { return this.catalogue.ready(); }
}
