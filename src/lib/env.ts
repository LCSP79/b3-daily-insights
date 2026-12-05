import { z } from "zod";

/**
 * Server environment, validated on first use (not at import) so that
 * `next build` and unit tests work without secrets.
 * Secrets live in Vercel / GitHub / Cloudflare settings — never in the repo.
 */
const serverEnvSchema = z.object({
  MONGODB_URI: z.string().url().or(z.string().startsWith("mongodb")),
  MONGODB_DB: z.string().min(1).default("b3_daily_insights"),
  AUTH_SECRET: z.string().min(32),
  AUTH_RESEND_KEY: z.string().min(1),
  EMAIL_FROM: z.string().min(3),
  ALLOWED_EMAILS: z.string().min(3),
  JOB_SECRET: z.string().min(32),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** Names (never values) of variables that are missing or invalid. */
export function listEnvProblems(source: NodeJS.ProcessEnv = process.env): string[] {
  const parsed = serverEnvSchema.safeParse(source);
  if (parsed.success) return [];
  return [...new Set(parsed.error.issues.map((i) => i.path.join(".")))];
}

let cached: ServerEnv | undefined;

export function getServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  if (cached && source === process.env) return cached;
  const parsed = serverEnvSchema.safeParse(source);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid or missing environment variables: ${missing}`);
  }
  if (source === process.env) cached = parsed.data;
  return parsed.data;
}
