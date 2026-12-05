import { timingSafeEqual } from "node:crypto";

/**
 * Job endpoints (/api/jobs/*) are called by the Cloudflare cron Worker or a
 * GitHub Action with `Authorization: Bearer <JOB_SECRET>`.
 * Returns false when the secret is not configured, so a missing secret never
 * leaves the endpoints open.
 */
export function isAuthorizedJobRequest(
  authorizationHeader: string | null,
  secret: string | undefined,
): boolean {
  if (!secret || secret.length < 32) return false;
  if (!authorizationHeader?.startsWith("Bearer ")) return false;

  const provided = Buffer.from(authorizationHeader.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}
