import { connection } from "next/server";
import { getMongoClient } from "@/lib/db";

/**
 * Public health check. Reports whether the app is up and whether MongoDB
 * answers a ping. Never returns secrets or data.
 */
export async function GET() {
  await connection(); // always run at request time, never prerendered
  let database: "ok" | "unconfigured" | "error" = "unconfigured";

  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      await client.db("admin").command({ ping: 1 });
      database = "ok";
    } catch {
      database = "error";
    }
  }

  const status = database === "error" ? 503 : 200;
  return Response.json(
    {
      status: status === 200 ? "ok" : "degraded",
      database,
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
      time: new Date().toISOString(),
    },
    { status },
  );
}
