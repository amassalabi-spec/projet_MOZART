import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';
import { verify } from 'jsonwebtoken';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    // @ts-ignore: Request.user is not declared by default
    (request as any).user = null;
    const token = (request as any).cookies?.token;
    if (!token) {
      return false;
    }
    try {
      const payload = verify(token, process.env.JWT_SECRET || 'super-secret-key');
      (request as any).user = payload;
      return true;
    } catch {
      return false;
    }
  }
}
