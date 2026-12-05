import { connection } from "next/server";
import { auth } from "@/auth";

/**
 * Reads the current session at request time. Auth.js uses crypto during
 * setup, which Cache Components refuses during prerendering, so we wait for
 * the incoming request first. Call only inside a <Suspense> boundary.
 */
export async function getSession() {
  await connection();
  return auth();
}
