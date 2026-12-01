import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from "@nestjs/common";
import type { Response } from "express";

@Catch()
export class SafeErrorsFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const raw = error.getResponse();
      const candidate = typeof raw === "string" ? raw : error.message;
      const code = /^[A-Z][A-Z0-9_]{0,79}$/.test(candidate) ? candidate : "INVALID_REQUEST";
      response.status(status).json({ error: code });
      return;
    }
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    const status =
      error && typeof error === "object" && "status" in error ? error.status : undefined;
    if (status === 400 || status === 413) {
      response
        .status(status)
        .json({ error: status === 413 ? "PAYLOAD_TOO_LARGE" : "INVALID_REQUEST" });
      return;
    }
    if (code === "P2002" || code === "P2003" || code === "P2034") {
      response.status(409).json({ error: "WRITE_CONFLICT" });
      return;
    }
    // Connection strings, SQL, transcripts and credentials never enter API errors or logs.
    response.status(503).json({ error: "DEPENDENCY_UNAVAILABLE" });
  }
}
