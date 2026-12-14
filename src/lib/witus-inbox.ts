import { createHmac } from "node:crypto";
import { env, hasWitusInbox } from "@/lib/env";

// Forwards operator-relevant events to BAM's one WitUS Inbox, following the Inbox's
// signed-webhook contract (claude/witus-inbox docs/webhook-contract.md and
// app/api/ingest/route.ts, read on origin/main 2026-12-09):
//
//   POST <INBOX_INGEST_URL>
//   X-Witus-Source:    <INBOX_SOURCE_SLUG>   (must be registered in the Inbox's INGEST_SOURCES)
//   X-Witus-Timestamp: <unix seconds>
//   X-Witus-Signature: sha256=<hex HMAC-SHA256(INBOX_INGEST_SECRET, `${timestamp}.${rawBody}`)>
//   { form_type, submitter_email?, submitter_name?, priority, payload }
//
// The Inbox refuses the WHOLE submission when one field breaks its schema (400) and
// refuses an unsigned or wrongly signed one (401), so every submission goes through
// toInboxContract first and every refusal is logged.
//
// Best effort: a dead or refusing Inbox never blocks the product action that triggered
// it, and this never throws. Inert (no request at all) until all three INBOX_* env vars
// are set. Logs carry the form type and the HTTP status only: never the body, an email,
// a name, the secret or the signature.

/** The Inbox's limits on the top-level fields (its ingest schema). */
export const INBOX_FORM_TYPE_MAX = 120;
export const INBOX_EMAIL_MAX = 255;
export const INBOX_NAME_MAX = 255;

/**
 * The pattern zod 4's `z.string().email()` applies (`z.regexes.email`), which the Inbox
 * uses for `submitter_email` (zod 4.3.6 in the Inbox's lockfile, checked 2026-12-09).
 * Copied, not imported, because this app has no zod dependency. Same pattern as
 * bam-landing-page's `lib/forms/inboxFields.ts`. If the Inbox schema changes, change this
 * with it.
 */
export const INBOX_EMAIL_PATTERN =
  /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/** True when the Inbox would accept this exact string as `submitter_email`. */
export function isInboxEmail(email: string): boolean {
  return email.length <= INBOX_EMAIL_MAX && INBOX_EMAIL_PATTERN.test(email);
}

/**
 * Every form type this app sends. A fixed list, so a form type is always 1 to 120
 * characters (the test checks each one) and the Inbox's filter sees stable names.
 */
export const INBOX_FORM_TYPES = ["support-thread"] as const;
export type InboxFormType = (typeof INBOX_FORM_TYPES)[number];

export type InboxPriority = "normal" | "high";

export interface InboxSubmission {
  form_type: InboxFormType;
  submitter_email?: string;
  submitter_name?: string;
  priority?: InboxPriority;
  payload: Record<string, unknown>;
}

/**
 * Shape a submission to the Inbox's limits right before it is sent. A blank or
 * whitespace-only name is left out instead of sent; a long name is cut to the limit. An
 * email the Inbox would refuse (blank, malformed, too long) is left out. Priority defaults
 * to "normal". Nothing in `payload` changes (the Inbox does not validate it).
 */
export function toInboxContract(submission: InboxSubmission): InboxSubmission {
  const shaped: InboxSubmission = {
    form_type: submission.form_type.trim().slice(0, INBOX_FORM_TYPE_MAX) as InboxFormType,
    priority: submission.priority === "high" ? "high" : "normal",
    payload: submission.payload,
  };

  const email =
    typeof submission.submitter_email === "string" ? submission.submitter_email.trim() : "";
  if (email && isInboxEmail(email)) shaped.submitter_email = email;

  const name =
    typeof submission.submitter_name === "string" ? submission.submitter_name.trim() : "";
  if (name) shaped.submitter_name = capText(name, INBOX_NAME_MAX);

  return shaped;
}

/**
 * Cut text to at most `max` UTF-16 code units (what zod's `.max()` counts) without splitting
 * an emoji or another character outside the Basic Multilingual Plane in half. A lone half
 * would reach the Inbox as broken text that its database may refuse.
 */
export function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

export interface InboxConfig {
  /** The Inbox's ingest endpoint (its `/api/ingest` route). */
  url: string;
  /** This app's slug in the Inbox's INGEST_SOURCES. */
  sourceSlug: string;
  /** The hmac_secret registered for that slug. */
  secret: string;
}

export type InboxSendResult =
  | { ok: true; status: number; id?: string }
  | { ok: false; reason: "unconfigured" }
  | { ok: false; reason: "refused"; status: number }
  | { ok: false; reason: "network" }
  | { ok: false; reason: "unsendable" };

/** The Inbox's signature: hex HMAC-SHA256 over `${timestamp}.${rawBody}`. */
export function signInboxBody(secret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

/**
 * Sign and POST one submission. Never throws and never retries: a 4xx is a permanent
 * refusal (a bad signature, an unregistered slug, or a schema miss), and a 5xx, timeout or
 * network failure is logged the same way; the caller's saved row stays the record.
 */
export async function postToInbox(
  config: InboxConfig,
  submission: InboxSubmission,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<InboxSendResult> {
  const shaped = toInboxContract(submission);
  let rawBody: string;
  try {
    // Sign the exact bytes that are sent. A payload JSON cannot hold (a BigInt, a cycle)
    // must not throw into the caller, whose row is already saved.
    rawBody = JSON.stringify(shaped);
  } catch (error) {
    console.error(
      "[witus-inbox] not sent form_type=%s err=%s",
      shaped.form_type,
      error instanceof Error ? error.name : "UnknownError",
    );
    return { ok: false, reason: "unsendable" };
  }
  const timestamp = Math.floor(now() / 1000).toString();
  const signature = signInboxBody(config.secret, timestamp, rawBody);

  try {
    const res = await fetchImpl(config.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Witus-Source": config.sourceSlug,
        "X-Witus-Timestamp": timestamp,
        "X-Witus-Signature": `sha256=${signature}`,
      },
      body: rawBody,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.error(
        "[witus-inbox] refused form_type=%s status=%d",
        shaped.form_type,
        res.status,
      );
      return { ok: false, reason: "refused", status: res.status };
    }
    let id: string | undefined;
    try {
      const body = (await res.json()) as { id?: unknown };
      if (typeof body.id === "string") id = body.id;
    } catch {
      // Accepted with a body that is not JSON: the status is what counts.
    }
    return { ok: true, status: res.status, id };
  } catch (error) {
    console.error(
      "[witus-inbox] send failed form_type=%s err=%s",
      shaped.form_type,
      error instanceof Error ? error.name : "UnknownError",
    );
    return { ok: false, reason: "network" };
  }
}

/** Send one submission with this deployment's Inbox settings, or do nothing when unset. */
export async function sendToInbox(submission: InboxSubmission): Promise<InboxSendResult> {
  if (!hasWitusInbox) return { ok: false, reason: "unconfigured" };
  return postToInbox(
    {
      url: env.INBOX_INGEST_URL as string,
      sourceSlug: env.INBOX_SOURCE_SLUG as string,
      secret: env.INBOX_INGEST_SECRET as string,
    },
    submission,
  );
}
