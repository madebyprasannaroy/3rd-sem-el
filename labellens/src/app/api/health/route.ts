// Ultra-lightweight health endpoint for connectivity probes (zero heavy imports).
export const dynamic = "force-dynamic";

export async function GET() {
  return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}

export async function HEAD() {
  return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}
