import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

@Controller()
export class GatewayController {
  @Get('health')
  health() {
    return { status: 'ok' };
  }

  @Get('api/v1/auth/me')
  @UseGuards(JwtAuthGuard)
  me() {
    return { authenticated: true };
  }
}
