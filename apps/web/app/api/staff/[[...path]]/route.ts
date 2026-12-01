import { NextResponse } from "next/server";

async function proxy(request: Request, context: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await context.params;
  const target = path.join("/");
  const id = "[a-f0-9-]{36}";
  const allowed =
    request.method === "GET"
      ? /^(auth\/me|calls|patients|intake-requests|safety-events|console\/(overview|policies|recovery|evaluations))$/.test(
          target,
        ) || new RegExp(`^calls/${id}(/events)?$`).test(target)
      : request.method === "POST"
        ? /^(auth\/(login|logout))$/.test(target) || new RegExp(`^sms/${id}/reply$`).test(target)
        : request.method === "PATCH" && new RegExp(`^intake-requests/${id}$`).test(target);
  if (!allowed) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const publicOrigin = process.env.PUBLIC_ORIGIN ?? "http://127.0.0.1:3000";
  if (request.method !== "GET" && request.headers.get("origin") !== publicOrigin)
    return NextResponse.json({ error: "ORIGIN_REJECTED" }, { status: 403 });
  const query = new URL(request.url).search;
  const body = request.method !== "GET" ? await request.text() : undefined;
  if (body && Buffer.byteLength(body) > 16384)
    return NextResponse.json({ error: "PAYLOAD_TOO_LARGE" }, { status: 413 });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Origin: publicOrigin,
  };
  const session = request.headers
    .get("cookie")
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => /^caregate_session=[A-Za-z0-9_-]{43}$/.test(s));
  if (session) headers.Cookie = session;
  for (const name of ["x-csrf-token", "idempotency-key"]) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  try {
    const result = await fetch(
      `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:3001"}/api/${target}${query}`,
      {
        method: request.method,
        body,
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      },
    );
    const response = new NextResponse(await result.text(), {
      status: result.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
    for (const cookie of result.headers.getSetCookie())
      response.headers.append("Set-Cookie", cookie);
    return response;
  } catch {
    return NextResponse.json({ error: "STAFF_API_UNAVAILABLE" }, { status: 503 });
  }
}
export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
