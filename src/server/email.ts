/**
 * Sends email through Resend's REST API (same key as the login links).
 * With the resend.dev test sender, Resend only delivers to the account
 * owner's address — fine for the single-user pilot.
 */

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export type SendEmail = (
  msg: EmailMessage,
) => Promise<{ ok: true; id: string } | { ok: false; message: string }>;

export const sendEmail: SendEmail = async (msg) => {
  const key = process.env.AUTH_RESEND_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return { ok: false, message: "AUTH_RESEND_KEY or EMAIL_FROM not set" };

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, text: msg.text }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) return { ok: false, message: body.message ?? `HTTP ${res.status}` };
    return { ok: true, id: body.id };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
};

/** First address in ALLOWED_EMAILS: the pilot's single recipient. */
export function ownerEmail(): string | undefined {
  return process.env.ALLOWED_EMAILS?.split(",")
    .map((e) => e.trim())
    .find(Boolean);
}
