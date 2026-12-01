import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { AuthRequest, AuthService } from "./auth.service.js";

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    request.actor = await this.auth.authenticate(request);
    return true;
  }
}
