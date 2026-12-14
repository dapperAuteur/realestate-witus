import type { Metadata } from "next";
import { resolveTenant, type TenantRecord } from "@/lib/tenant";

// Per-tenant SEO. White-label rule applies: an agency's pages describe the
// AGENCY and its listings, never RealEstate.WitUS.

export function tenantMetadata(tenant: TenantRecord): Metadata {
  const name = tenant.theme.name ?? tenant.name;
  const description = tenant.tagline ?? `Explore listings from ${name}.`;
  const og = tenant.theme.ogDefaultUrl;
  const favicon = tenant.theme.faviconUrl;
  return {
    // absolute: escapes the root "| RealEstate.WitUS" template (white-label rule).
    title: { absolute: name, template: `%s | ${name}` },
    description,
    openGraph: {
      title: name,
      description,
      type: "website",
      // Real photo when the agency set one; branded generated card otherwise.
      images: [{ url: og ?? "/og", width: 1200, height: 630 }],
    },
    manifest: "/manifest.webmanifest",
    // The root layout's icons are the WitUS favicon, for the platform surface only.
    // An agency tab shows the agency's own favicon or none (null clears the inherited
    // WitUS icons), the same choice the per-host manifest makes.
    icons: favicon ? { icon: [{ url: favicon }], apple: [{ url: favicon }] } : null,
  };
}

/**
 * Metadata for whatever host is asking: {} on the platform surface (the root
 * RealEstate.WitUS metadata stands), the agency's own on an agency host. Shared
 * by the [lang] layout and the root not-found page, so an agency's 404 tab
 * never says RealEstate.WitUS.
 */
export async function hostMetadata(): Promise<Metadata> {
  const tenant = await resolveTenant().catch(() => null);
  if (!tenant || tenant.flags.platform) return {};
  return tenantMetadata(tenant);
}
