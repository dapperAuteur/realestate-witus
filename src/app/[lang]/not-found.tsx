import { NotFoundContent } from "@/components/not-found-content";

// Catches notFound() called by a page under /[lang] (wrong-role admin visits, unknown
// tenants, stale listing slugs) and renders inside the [lang] layout's SiteChrome.
// Mistyped URLs no longer come here: no route matches them, so Next renders the root
// not-found with a real 404 status (bug 01, 2026-12-14). In-page notFound() calls still
// answer 200, because [lang]/loading.tsx has already streamed by then.
export default function LangNotFound() {
  return <NotFoundContent />;
}
