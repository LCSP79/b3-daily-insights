import { connection } from "next/server";
import { getMongoClient } from "@/lib/db";
import { listEnvProblems } from "@/lib/env";

/**
 * Public health check. Reports whether the app is up, which environment
 * variables are missing or invalid (names only, never values), and whether
 * MongoDB answers a ping. Never returns secrets or data.
 */
export async function GET() {
  await connection(); // always run at request time, never prerendered
  const envProblems = listEnvProblems();

  let database: "ok" | "unconfigured" | "error" = "unconfigured";
  let databaseError: string | undefined;

  if (process.env.MONGODB_URI && !envProblems.includes("MONGODB_URI")) {
    try {
      const client = await getMongoClient();
      await client.db("admin").command({ ping: 1 });
      database = "ok";
    } catch (err) {
      database = "error";
      // Error class/code only — messages can echo connection details.
      databaseError = err instanceof Error ? err.name : "UnknownError";
    }
  }

  const healthy = envProblems.length === 0 && database === "ok";
  return Response.json(
    {
      status: healthy ? "ok" : "degraded",
      config: envProblems.length === 0 ? "ok" : { invalidOrMissing: envProblems },
      database,
      ...(databaseError ? { databaseError } : {}),
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
      time: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503 },
  );
}
