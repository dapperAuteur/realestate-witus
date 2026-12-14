import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SiteChrome } from "@/components/site-chrome";
import { hasLocale } from "@/lib/dictionaries";
import { hostMetadata } from "@/lib/seo";

// Tenant chrome lives in SiteChrome, shared with the root not-found page so a
// mistyped URL answers a real 404 inside the same header (bug 01, 2026-12-14).

export async function generateMetadata(): Promise<Metadata> {
  // Platform hosts keep the root RealEstate.WitUS metadata; agencies get their own.
  return hostMetadata();
}

export default async function LangLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <SiteChrome lang={lang}>{children}</SiteChrome>;
}
