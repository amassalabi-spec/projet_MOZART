import { Module } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';
import { JwtAuthGuard } from './jwt-auth.guard';
import { GatewayController } from './gateway.controller';

@Module({
  providers: [HttpExceptionFilter, JwtAuthGuard],
  controllers: [GatewayController],
})
export class GatewayModule {}
