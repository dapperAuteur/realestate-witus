import { headers } from "next/headers";
import Link from "next/link";
import { PlatformHeader } from "@/components/platform-header";
import { SessionBar } from "@/components/session-bar";
import { TenantHeader } from "@/components/tenant-header";
import { brandCssVars } from "@/lib/brand-presets";
import { DEMO_TENANT_SLUG } from "@/lib/demo/seed";
import { getDictionary, type Locale } from "@/lib/dictionaries";
import { hasDemoLogin } from "@/lib/env";
import { fontPairCssVars } from "@/lib/fonts";
import { isPlatformHost } from "@/lib/platform-host";
import { getSessionUser } from "@/lib/rbac";
import { resolveTenant } from "@/lib/tenant";

/**
 * The app shell: resolves the tenant from the request Host and applies its brand preset and
 * font pair as CSS custom properties (pages below use var(--brand-accent); headings opt into
 * var(--font-heading)), then draws the session bar, the demo ribbon, and the platform header
 * (with Sign in) or the agency's own header.
 *
 * Two callers: the [lang] layout, and the root not-found page, which Next renders for every
 * URL no route matches. The root not-found sits outside [lang] (and so outside
 * [lang]/loading.tsx), which is what lets it answer a real 404 while still drawing this shell
 * in the server HTML (witus docs/shared-ui-ux-dx.md, "Error pages keep the app shell").
 */
export async function SiteChrome({
  lang,
  children,
}: {
  lang: Locale;
  children: React.ReactNode;
}) {
  const dict = await getDictionary(lang);

  const tenant = await resolveTenant().catch(() => null);
  const user = await getSessionUser().catch(() => null);
  const showDemoRibbon =
    tenant?.slug === DEMO_TENANT_SLUG && hasDemoLogin && !user;
  // Same platform test as the home and roadmap pages: a tenant flagged platform,
  // or no tenant on a platform host. Agency hosts never get the platform header.
  const onPlatform = Boolean(
    tenant?.flags.platform ||
      (!tenant && isPlatformHost((await headers()).get("host"))),
  );
  const vars = {
    ...brandCssVars(tenant?.theme.presetKey),
    ...fontPairCssVars(tenant?.theme.fontPairKey),
  };

  return (
    <div
      style={{ ...vars, fontFamily: "var(--font-body, inherit)" }}
      className="min-h-dvh"
    >
      <SessionBar lang={lang} dict={dict} />
      {showDemoRibbon ? (
        <aside
          role="note"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-b border-slate-200 bg-slate-900 px-4 py-2 text-center text-xs text-white dark:border-slate-800 dark:bg-slate-100 dark:text-slate-900"
        >
          <span>{dict.demoRibbon.text}</span>
          <Link
            href={`/${lang}/sign-in`}
            className="inline-flex min-h-8 items-center font-semibold underline underline-offset-4 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
          >
            {dict.demoRibbon.cta}
          </Link>
        </aside>
      ) : null}
      {onPlatform ? (
        <PlatformHeader lang={lang} dict={dict} signedIn={Boolean(user)} />
      ) : null}
      {tenant && !tenant.flags.platform ? (
        <div className="print:hidden">
          <TenantHeader tenant={tenant} dict={dict} lang={lang} />
        </div>
      ) : null}
      {children}
    </div>
  );
}
