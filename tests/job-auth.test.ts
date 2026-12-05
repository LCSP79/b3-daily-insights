import { describe, expect, it } from "vitest";
import { isAuthorizedJobRequest } from "@/lib/job-auth";

const secret = "a".repeat(40);

describe("isAuthorizedJobRequest", () => {
  it("accepts the exact bearer secret", () => {
    expect(isAuthorizedJobRequest(`Bearer ${secret}`, secret)).toBe(true);
  });

  it("rejects a wrong, missing or malformed header", () => {
    expect(isAuthorizedJobRequest(`Bearer ${"b".repeat(40)}`, secret)).toBe(false);
    expect(isAuthorizedJobRequest(`Bearer ${secret}x`, secret)).toBe(false);
    expect(isAuthorizedJobRequest(secret, secret)).toBe(false);
    expect(isAuthorizedJobRequest(null, secret)).toBe(false);
  });

  it("stays closed when the secret is missing or too short", () => {
    expect(isAuthorizedJobRequest("Bearer ", undefined)).toBe(false);
    expect(isAuthorizedJobRequest("Bearer short", "short")).toBe(false);
  });
});
