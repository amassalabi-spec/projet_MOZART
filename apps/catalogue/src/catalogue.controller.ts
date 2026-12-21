import { Controller, Get } from '@nestjs/common';

@Controller()
export class CatalogueController {
  @Get()
  index() {
    return { message: 'Catalogue service is running' };
  }
}
