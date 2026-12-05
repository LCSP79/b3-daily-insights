import { describe, expect, it } from "vitest";
import { isAllowed, parseAllowlist } from "@/lib/allowlist";

describe("parseAllowlist", () => {
  it("returns an empty set when unset or blank", () => {
    expect(parseAllowlist(undefined).size).toBe(0);
    expect(parseAllowlist("").size).toBe(0);
    expect(parseAllowlist(" , ").size).toBe(0);
  });

  it("trims and lowercases entries", () => {
    const list = parseAllowlist(" Owner@Example.com ,second@example.com");
    expect([...list]).toEqual(["owner@example.com", "second@example.com"]);
  });
});

describe("isAllowed", () => {
  const list = parseAllowlist("owner@example.com");

  it("allows a listed email regardless of case and spaces", () => {
    expect(isAllowed("owner@example.com", list)).toBe(true);
    expect(isAllowed("  OWNER@example.COM ", list)).toBe(true);
  });

  it("rejects unlisted, empty and missing emails", () => {
    expect(isAllowed("someone@example.com", list)).toBe(false);
    expect(isAllowed("", list)).toBe(false);
    expect(isAllowed(null, list)).toBe(false);
    expect(isAllowed(undefined, list)).toBe(false);
  });

  it("rejects everyone when the allowlist is empty", () => {
    expect(isAllowed("owner@example.com", parseAllowlist(""))).toBe(false);
  });
});
