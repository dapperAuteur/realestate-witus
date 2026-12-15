import type { Metadata } from "next";
import { NotFoundContent } from "@/components/not-found-content";
import { SiteChrome } from "@/components/site-chrome";
import { DEFAULT_LOCALE } from "@/lib/locales";
import { hostMetadata } from "@/lib/seo";

/**
 * Root 404: every URL no route matches (such as /en/this-does-not-exist), and an
 * unknown locale from the [lang] layout. It sits outside /[lang], so
 * [lang]/loading.tsx does not stream first and the status line is a real 404
 * (bug 01, 2026-12-14). It draws the same shell as every /[lang] page (header
 * with Sign in, platform footer) in the server HTML (witus
 * docs/shared-ui-ux-dx.md, "Error pages keep the app shell"). The listing embed
 * keeps its own headless 404 (src/app/embed/not-found.tsx).
 *
 * not-found gets no params and the middleware sets no locale header, so the
 * shell uses the default locale.
 */
export async function generateMetadata(): Promise<Metadata> {
  // An agency host's 404 tab carries the agency's title and icons, never RealEstate.WitUS.
  return hostMetadata();
}

export default function RootNotFound() {
  return (
    <SiteChrome lang={DEFAULT_LOCALE}>
      <NotFoundContent />
    </SiteChrome>
  );
}
