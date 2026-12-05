import NextAuth from "next-auth";
import Resend from "next-auth/providers/resend";
import { MongoDBAdapter } from "@auth/mongodb-adapter";
import { getServerEnv } from "@/lib/env";
import { getMongoClient } from "@/lib/db";
import { isAllowed, parseAllowlist } from "@/lib/allowlist";

/**
 * Email magic-link login (no passwords). Only addresses in ALLOWED_EMAILS
 * can sign in. Config is built lazily so the build doesn't need secrets.
 */
export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const env = getServerEnv();
  const allowlist = parseAllowlist(env.ALLOWED_EMAILS);

  return {
    secret: env.AUTH_SECRET,
    adapter: MongoDBAdapter(() => getMongoClient(), { databaseName: env.MONGODB_DB }),
    providers: [Resend({ apiKey: env.AUTH_RESEND_KEY, from: env.EMAIL_FROM })],
    session: { strategy: "database" },
    pages: {
      signIn: "/entrar",
      verifyRequest: "/entrar/verifique",
      error: "/entrar",
    },
    callbacks: {
      // Runs before the magic link is sent and again when it is used.
      signIn({ user }) {
        return isAllowed(user.email, allowlist);
      },
    },
  };
});
