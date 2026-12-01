import {
  ForbiddenException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import { DatabaseService } from "../database/database.service.js";
import { newToken, tokenHash, verifyPassword } from "./crypto.js";

export type StaffPrincipal = {
  kind: "staff";
  id: string;
  sessionHash: string;
  csrfHash: string;
  memberships: { surgeryId: string; role: "RECEPTIONIST" | "PRACTICE_ADMIN" }[];
};
export type WorkerPrincipal = { kind: "worker"; id: string; surgeryId: string };
export type Principal = StaffPrincipal | WorkerPrincipal;
export type AuthRequest = Request & { actor?: Principal };
const cookieName = "caregate_session";

@Injectable()
export class AuthService {
  private readonly attempts = new Map<string, { count: number; until: number }>();
  constructor(private readonly database: DatabaseService) {}

  checkOrigin(request: Request) {
    const origin = request.get("origin");
    if (origin && origin !== (process.env.PUBLIC_ORIGIN ?? "http://127.0.0.1:3000"))
      throw new ForbiddenException("ORIGIN_REJECTED");
  }

  async login(email: string, password: string, request: Request) {
    this.checkOrigin(request);
    const key = tokenHash(`${request.ip ?? "local"}:${email.toLowerCase()}`);
    const now = Date.now();
    for (const [k, v] of this.attempts) if (v.until < now) this.attempts.delete(k);
    if (this.attempts.size >= 1000 && !this.attempts.has(key))
      throw new HttpException("LOGIN_RATE_LIMIT", 429);
    const attempt = this.attempts.get(key) ?? { count: 0, until: now + 60000 };
    attempt.count++;
    this.attempts.set(key, attempt);
    if (attempt.count > 10) throw new HttpException("LOGIN_RATE_LIMIT", 429);
    const user = await this.database.db.staffUser.findUnique({
      where: { email: email.toLowerCase() },
    });
    // Perform the same expensive operation for unknown/disabled users; never return password hashes.
    const dummy = `scrypt:${"0".repeat(32)}:${"0".repeat(128)}`;
    const valid = await verifyPassword(password, user?.passwordHash ?? dummy);
    if (!valid || !user?.active) throw new UnauthorizedException("INVALID_CREDENTIALS");
    const token = newToken();
    const csrf = newToken();
    const expiresAt = new Date(now + 8 * 3600000);
    await this.database.db.staffSession.create({
      data: { tokenHash: tokenHash(token), csrfHash: tokenHash(csrf), userId: user.id, expiresAt },
    });
    return { token, csrf, expiresAt, userId: user.id };
  }

  async authenticate(request: Request): Promise<Principal> {
    const bearer = request.get("authorization");
    const cookie = request.headers.cookie
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1);
    if (bearer && cookie) throw new UnauthorizedException("AMBIGUOUS_CREDENTIALS");
    if (bearer) {
      const token = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(bearer)?.[1];
      if (!token) throw new UnauthorizedException();
      const credential = await this.database.db.workerCredential.findUnique({
        where: { tokenHash: tokenHash(token) },
      });
      if (!credential?.active || credential.expiresAt.getTime() <= Date.now())
        throw new UnauthorizedException();
      return { kind: "worker", id: credential.id, surgeryId: credential.surgeryId };
    }
    if (!cookie || !/^[A-Za-z0-9_-]{43}$/.test(cookie)) throw new UnauthorizedException();
    const session = await this.database.db.staffSession.findUnique({
      where: { tokenHash: tokenHash(cookie) },
      include: { user: { include: { memberships: true } } },
    });
    if (!session || session.expiresAt.getTime() <= Date.now() || !session.user.active)
      throw new UnauthorizedException();
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      this.checkOrigin(request);
      const csrf = request.get("x-csrf-token");
      if (!csrf || tokenHash(csrf) !== session.csrfHash)
        throw new ForbiddenException("CSRF_REJECTED");
    }
    return {
      kind: "staff",
      id: session.userId,
      sessionHash: session.tokenHash,
      csrfHash: session.csrfHash,
      memberships: session.user.memberships.map((m) => ({ surgeryId: m.surgeryId, role: m.role })),
    };
  }

  async logout(actor: StaffPrincipal) {
    await this.database.db.staffSession.deleteMany({ where: { tokenHash: actor.sessionHash } });
  }
}

export function staff(actor?: Principal): StaffPrincipal {
  if (!actor || actor.kind !== "staff") throw new ForbiddenException("STAFF_REQUIRED");
  return actor;
}
export function worker(actor?: Principal): WorkerPrincipal {
  if (!actor || actor.kind !== "worker") throw new ForbiddenException("WORKER_REQUIRED");
  return actor;
}
export function tenantScope(actor: Principal): string[] {
  return actor.kind === "worker" ? [actor.surgeryId] : actor.memberships.map((m) => m.surgeryId);
}
export const sessionCookie = cookieName;
