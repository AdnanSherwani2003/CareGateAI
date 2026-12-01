export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const origin = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:3001";
    const response = await fetch(new URL("/api/foundation", origin), {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error("API unavailable");
    const data: unknown = await response.json();
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "FOUNDATION_API_UNAVAILABLE" }, { status: 503 });
  }
}
