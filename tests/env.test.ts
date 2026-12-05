import { describe, expect, it } from "vitest";
import { getServerEnv, listEnvProblems } from "@/lib/env";

const valid = {
  MONGODB_URI: "mongodb+srv://user:pass@cluster.example.mongodb.net",
  AUTH_SECRET: "s".repeat(32),
  AUTH_RESEND_KEY: "re_test",
  EMAIL_FROM: "B3 Insights <onboarding@resend.dev>",
  ALLOWED_EMAILS: "owner@example.com",
  JOB_SECRET: "j".repeat(32),
} as unknown as NodeJS.ProcessEnv;

describe("getServerEnv", () => {
  it("parses a complete environment and applies defaults", () => {
    const env = getServerEnv(valid);
    expect(env.MONGODB_DB).toBe("b3_daily_insights");
  });

  it("names every missing variable in the error", () => {
    expect(() => getServerEnv({} as NodeJS.ProcessEnv)).toThrow(/MONGODB_URI.*AUTH_SECRET/);
  });

  it("lists problem variable names without values", () => {
    expect(listEnvProblems(valid)).toEqual([]);
    const problems = listEnvProblems({ ...valid, AUTH_SECRET: "x", EMAIL_FROM: undefined });
    expect(problems.sort()).toEqual(["AUTH_SECRET", "EMAIL_FROM"]);
  });

  it("rejects a short JOB_SECRET", () => {
    expect(() => getServerEnv({ ...valid, JOB_SECRET: "short" })).toThrow(/JOB_SECRET/);
  });
});
