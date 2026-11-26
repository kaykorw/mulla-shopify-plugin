import prisma from "../db.server";

/**
 * Health check for the host's load balancer or uptime monitor: GET /healthz.
 * 200 when the server is up and the database answers, 503 otherwise. Reveals nothing else.
 */
export const loader = async () => {
  try {
    await prisma.$queryRaw`SELECT 1`;

    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[mulla] Health check: database unreachable:", error);

    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
};
