/**
 * Email allowlist for login. The pilot is single-user: only addresses listed
 * in ALLOWED_EMAILS (comma-separated) may receive a magic link or sign in.
 */

export function parseAllowlist(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((e) => normalizeEmail(e))
      .filter((e) => e.length > 0),
  );
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isAllowed(email: string | null | undefined, allowlist: Set<string>): boolean {
  if (!email) return false;
  return allowlist.has(normalizeEmail(email));
}
