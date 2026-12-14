import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Error pages keep the app shell (witus docs/shared-ui-ux-dx.md), and a mistyped URL answers a
 * real 404 (bug 01, 2026-12-14). Unmatched URLs reach the ROOT not-found, which sits outside
 * [lang]/loading.tsx (so the status is not committed as 200 before notFound() runs) and draws
 * the same SiteChrome as the [lang] layout (header + Sign in). A catch-all page under [lang]
 * would bring the soft 404 back. not-found.test.tsx renders the result.
 */
const ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf-8");

describe("error pages keep the app shell", () => {
  it("no catch-all page under /[lang]: unmatched URLs get the root not-found and a 404", () => {
    expect(existsSync(join(ROOT, "src/app/[lang]/[...missing]"))).toBe(false);
    expect(existsSync(join(ROOT, "src/app/[lang]/[[...missing]]"))).toBe(false);
  });

  it("the [lang] layout and the root not-found share one SiteChrome", () => {
    expect(read("src/app/[lang]/layout.tsx")).toMatch(/<SiteChrome lang=\{lang\}>/);
    const root = read("src/app/not-found.tsx");
    expect(root).toMatch(/<SiteChrome lang=\{DEFAULT_LOCALE\}>/);
    expect(root).toMatch(/<NotFoundContent \/>/);
    // The agency's title and icons come from the same source as every [lang] page.
    expect(root).toMatch(/export async function generateMetadata/);
    expect(root).toMatch(/hostMetadata\(\)/);
    expect(read("src/app/[lang]/layout.tsx")).toMatch(/hostMetadata\(\)/);
  });

  it("the route-level loading state stays", () => {
    expect(existsSync(join(ROOT, "src/app/[lang]/loading.tsx"))).toBe(true);
  });

  it("the 404 body renders the platform footer, a home link and a Sign in link", () => {
    const src = read("src/components/not-found-content.tsx");
    expect(src).toContain("<NotFoundFooter />");
    expect(src).toMatch(/href="\/"/);
    expect(src).toMatch(/Sign in/);
    expect(src.match(/<h1/g)).toHaveLength(1);
    expect(read("src/app/[lang]/not-found.tsx")).toMatch(/<NotFoundContent \/>/);
  });

  it("the listing embed keeps a headless 404 (no site chrome in an agent's iframe)", () => {
    const src = read("src/app/embed/not-found.tsx");
    expect(src).not.toMatch(/SiteChrome|Header|Footer/);
    expect(src).toMatch(/href="\/"/);
    expect(src.match(/<h1/g)).toHaveLength(1);
  });

  it("global-error carries its own home and Sign in links", () => {
    const src = read("src/app/global-error.tsx");
    expect(src).toMatch(/href="\/"/);
    expect(src).toMatch(/href="\/en\/sign-in"/);
  });
});
