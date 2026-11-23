// Forwards /api/heal/<path> to the FastAPI service. Keeps the browser on one
// origin (no CORS setup) and lets API_URL change at runtime on Railway.
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const API_URL = () => (process.env.API_URL || "http://localhost:8000").replace(/\/$/, "");

async function forward(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const target = `${API_URL()}/${path.join("/")}${req.nextUrl.search}`;
  try {
    const res = await fetch(target, {
      method: req.method,
      headers: {
        "content-type": req.headers.get("content-type") ?? "application/json",
        ...Object.fromEntries(["authorization", "x-heal-view-as"].flatMap((h) => {
          const v = req.headers.get(h);
          return v ? [[h, v]] : [];
        })),
      },
      body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.text(),
      cache: "no-store",
    });
    if (res.status === 204) return new Response(null, { status: 204 });
    return new Response(res.body, {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
    });
  } catch {
    return Response.json({ detail: `Can't reach HEAL API at ${API_URL()}` }, { status: 502 });
  }
}

export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
