import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthService } from './auth.service.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import { UserContextService } from './user-context.service.js';

const DEV_SESSION_ID = '00000000-0000-4000-8000-000000000099';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly context: UserContextService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(), context.getClass(),
    ])) return true;

    const header = context.switchToHttp().getRequest<{ headers: { authorization?: string } }>()
      .headers.authorization;
    const match = /^Bearer (\S+)$/i.exec(header ?? '');
    const identity = match ? await this.auth.authenticate(match[1]) : null;
    if (identity) {
      this.context.set(identity.userId, identity.sessionId);
      return true;
    }

    if (this.tryDevSkipAuth()) {
      return true;
    }

    throw new UnauthorizedException('请先登录');
  }

  private tryDevSkipAuth(): boolean {
    if (this.config.get<string>('DEV_SKIP_AUTH') !== 'true') return false;
    if (this.config.get<string>('NODE_ENV') === 'production') return false;

    const devUserId = this.config.get<string>('DEV_USER_ID')?.trim();
    if (!devUserId) return false;

    this.context.set(devUserId, DEV_SESSION_ID);
    return true;
  }
}
