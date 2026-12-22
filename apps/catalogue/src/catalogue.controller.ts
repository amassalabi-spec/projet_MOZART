import { Controller, Get, Query } from '@nestjs/common';

@Controller()
export class CatalogueController {
  @Get()
  index() {
    return { message: 'Catalogue service is running' };
  }

  @Get('search')
  search(@Query('q') query?: string) {
    // TODO: implement real search against public_books table
    return [
      { bookId: 'mock-1', title: 'Mock Book 1', sourceId: 'src-1' },
      { bookId: 'mock-2', title: 'Mock Book 2', sourceId: 'src-2' },
    ];
  }
}
