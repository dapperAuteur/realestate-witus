import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The session and membership lookups are memoized per request with React's cache()
 * (BAM, 2026-12-15: "cache it"). Since the real-404 fix (bug 01) the root not-found's
 * SiteChrome renders in every page's RSC payload beside the [lang] layout's, so the
 * session bar runs twice per page; without cache() a signed-in staff member on an
 * agency host paid two membership queries per page. cache() only dedupes inside a
 * server render, so a behavioral test is not practical; this checks the source instead.
 */
const ROOT = join(__dirname, "..", "..");
const rbac = readFileSync(join(ROOT, "src/lib/rbac.ts"), "utf-8");

describe("rbac lookups are memoized per request", () => {
  it("imports cache from react", () => {
    expect(rbac).toMatch(/import \{ cache \} from "react";/);
  });

  it("getSessionUser is wrapped in cache()", () => {
    expect(rbac).toMatch(/export const getSessionUser = cache\(\s*async \(/);
  });

  it("getMembership is wrapped in cache()", () => {
    expect(rbac).toMatch(/export const getMembership = cache\(\s*async \(/);
    expect(rbac).not.toMatch(/export async function getMembership/);
  });
});
