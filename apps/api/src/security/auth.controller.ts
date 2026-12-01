import { Body, Controller, Get, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { ContractPipe } from "../validation.js";
import { AuthGuard } from "./auth.guard.js";
import { AuthService, sessionCookie, staff, type AuthRequest } from "./auth.service.js";

@Controller("api/auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("login")
  async login(
    @Body(new ContractPipe("StaffLogin")) body: { email: string; password: string },
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const login = await this.auth.login(body.email, body.password, request);
    response.cookie(sessionCookie, login.token, {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.SESSION_COOKIE_SECURE === "true",
      path: "/api",
      expires: login.expiresAt,
    });
    response.setHeader("Cache-Control", "no-store");
    return {
      user_id: login.userId,
      csrf_token: login.csrf,
      expires_at: login.expiresAt.toISOString(),
    };
  }

  @Get("me")
  @UseGuards(AuthGuard)
  me(@Req() request: AuthRequest) {
    const actor = staff(request.actor);
    return {
      user_id: actor.id,
      memberships: actor.memberships.map((m) => ({ surgery_id: m.surgeryId, role: m.role })),
    };
  }

  @Post("logout")
  @UseGuards(AuthGuard)
  async logout(@Req() request: AuthRequest, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(staff(request.actor));
    response.clearCookie(sessionCookie, {
      path: "/api",
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.SESSION_COOKIE_SECURE === "true",
    });
    return { logged_out: true };
  }
}
