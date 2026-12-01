import { NextResponse } from "next/server";

async function proxy(request: Request, context: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await context.params;
  const target = path.join("/");
  const allowed =
    request.method === "GET"
      ? target === "status"
      : target === "sessions" || /^sessions\/[a-f0-9-]{36}\/(?:token|end)$/.test(target);
  if (!allowed) return NextResponse.json({ message: "NOT_FOUND" }, { status: 404 });
  const publicOrigin = process.env.PUBLIC_ORIGIN ?? "http://127.0.0.1:3000";
  if (request.method !== "GET" && request.headers.get("origin") !== publicOrigin)
    return NextResponse.json({ message: "ORIGIN_REJECTED" }, { status: 403 });
  const body = request.method === "POST" ? await request.text() : undefined;
  if (body && Buffer.byteLength(body) > 4096)
    return NextResponse.json({ message: "INVALID_REQUEST" }, { status: 413 });
  try {
    const result = await fetch(
      `${process.env.API_INTERNAL_URL ?? "http://127.0.0.1:3001"}/api/voice/${target}`,
      {
        method: request.method,
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
        headers: {
          "Content-Type": "application/json",
          Origin: request.headers.get("origin") ?? "",
        },
      },
    );
    return new NextResponse(await result.text(), {
      status: result.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ message: "VOICE_API_UNAVAILABLE" }, { status: 503 });
  }
}
export const GET = proxy;
export const POST = proxy;
