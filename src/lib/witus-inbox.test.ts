import { createHmac, timingSafeEqual } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// The sender, checked against the WitUS Inbox's own contract (claude/witus-inbox
// app/api/ingest/route.ts and lib/hmac.ts, origin/main 2026-12-09). Before this file the
// sender signed the body alone, sent no X-Witus-Source or X-Witus-Timestamp, and sent
// { source, type, sentAt, payload } with no form_type: a 401 on every send, never logged.

const state = { configured: false };

vi.mock("@/lib/env", () => ({
  env: {
    get INBOX_INGEST_URL() {
      return state.configured ? "https://inbox.example.test/api/ingest" : undefined;
    },
    get INBOX_INGEST_SECRET() {
      return state.configured ? SECRET : undefined;
    },
    get INBOX_SOURCE_SLUG() {
      return state.configured ? "realestate-witus" : undefined;
    },
  },
  get hasWitusInbox() {
    return state.configured;
  },
}));

const SECRET = "test-secret-0123456789abcdef0123456789abcdef";

const {
  INBOX_FORM_TYPES,
  INBOX_FORM_TYPE_MAX,
  isInboxEmail,
  capText,
  postToInbox,
  sendToInbox,
  toInboxContract,
} = await import("./witus-inbox");

type FetchArgs = [string, RequestInit];

function fakeFetch(status: number, body: unknown = { ok: status < 300, id: "sub-1" }) {
  const calls: FetchArgs[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

/** The Inbox's verifySignature (lib/hmac.ts): HMAC over `${ts}.${rawBody}`, constant-time compare. */
function inboxVerifies(secret: string, timestamp: string, rawBody: string, header: string): boolean {
  const signature = header.startsWith("sha256=") ? header.slice(7) : header;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const a = Buffer.from(signature, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

const CONFIG = {
  url: "https://inbox.example.test/api/ingest",
  sourceSlug: "realestate-witus",
  secret: SECRET,
};

afterEach(() => {
  state.configured = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("isInboxEmail (the Inbox's zod 4 email rule)", () => {
  const looseOldCheck = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  it.each(["a@b.c", "a..b@example.com", "x@-example.com", "é@example.com", ".a@example.com"])(
    "refuses %s, which the loose pattern accepted",
    (address) => {
      expect(looseOldCheck.test(address)).toBe(true);
      expect(isInboxEmail(address)).toBe(false);
    },
  );

  it("refuses an address over 255 characters", () => {
    const long = `${"a".repeat(250)}@example.com`;
    expect(long.length).toBeGreaterThan(255);
    expect(isInboxEmail(long)).toBe(false);
  });

  it.each(["agent@example.com", "first.last+tag@mail.example.co", "o'neil@example.org"])(
    "accepts %s",
    (address) => {
      expect(isInboxEmail(address)).toBe(true);
    },
  );

  // Verdicts of the Inbox's own z.string().email().max(255) (zod 4.3.6), run 2026-12-09, for
  // edges a hand-edited pattern tends to get wrong: a trailing newline, a browser-valid
  // address with no dot, a digit in the TLD, case, and the exact 255 cap.
  const at255 = `${"a".repeat(255 - "@example.com".length)}@example.com`;
  it.each([
    ["agent@example.com\n", false],
    [" agent@example.com", false],
    ["agent@example", false],
    ["agent@example.c0m", false],
    ["agent.@example.com", false],
    ["agent@example.com.", false],
    ["first&last@example.com", false],
    ["A.Gent@EXAMPLE.COM", true],
    [at255, true],
    [`${at255}m`, false],
  ])("matches the Inbox's verdict on %j", (address, inboxAccepts) => {
    expect(isInboxEmail(address)).toBe(inboxAccepts);
  });
});

describe("toInboxContract", () => {
  it("omits a blank or whitespace-only name instead of sending it", () => {
    for (const name of ["", "   ", "\n\t"]) {
      const shaped = toInboxContract({
        form_type: "support-thread",
        submitter_name: name,
        payload: {},
      });
      expect(shaped).not.toHaveProperty("submitter_name");
    }
  });

  it("trims a name and caps it at 255 characters", () => {
    expect(
      toInboxContract({ form_type: "support-thread", submitter_name: "  Ama  ", payload: {} })
        .submitter_name,
    ).toBe("Ama");
    expect(
      toInboxContract({
        form_type: "support-thread",
        submitter_name: "n".repeat(300),
        payload: {},
      }).submitter_name,
    ).toHaveLength(255);
  });

  it("never cuts an emoji in half at the 255 cap", () => {
    // 254 letters, then an emoji (two UTF-16 units): a plain slice(0, 255) keeps only the
    // emoji's first half, which the Inbox's database may refuse.
    const name = `${"n".repeat(254)}\u{1F600}tail`;
    expect(name.slice(0, 255).charCodeAt(254)).toBeGreaterThanOrEqual(0xd800);
    const shaped = toInboxContract({ form_type: "support-thread", submitter_name: name, payload: {} });
    expect(shaped.submitter_name).toBe("n".repeat(254));
    expect(capText(`${"n".repeat(253)}\u{1F600}`, 255)).toBe(`${"n".repeat(253)}\u{1F600}`);
    expect(capText("short", 255)).toBe("short");
  });

  it("omits an email the Inbox would refuse and keeps a good one, trimmed", () => {
    for (const email of ["a@b.c", "", "   "]) {
      expect(
        toInboxContract({ form_type: "support-thread", submitter_email: email, payload: {} }),
      ).not.toHaveProperty("submitter_email");
    }
    expect(
      toInboxContract({
        form_type: "support-thread",
        submitter_email: " agent@example.com ",
        payload: {},
      }).submitter_email,
    ).toBe("agent@example.com");
  });

  it("defaults priority to normal and leaves the payload alone", () => {
    const payload = { thread_id: "t1" };
    const shaped = toInboxContract({ form_type: "support-thread", payload });
    expect(shaped.priority).toBe("normal");
    expect(shaped.payload).toBe(payload);
  });

  it("every form type fits the Inbox's 1 to 120 characters", () => {
    for (const formType of INBOX_FORM_TYPES) {
      expect(formType.length).toBeGreaterThanOrEqual(1);
      expect(formType.length).toBeLessThanOrEqual(INBOX_FORM_TYPE_MAX);
    }
  });

  it("allows only normal or high as the priority (type check)", () => {
    // @ts-expect-error "urgent" is not a priority the Inbox accepts.
    const shaped = toInboxContract({ form_type: "support-thread", priority: "urgent", payload: {} });
    expect(shaped.priority).toBe("normal");
  });
});

describe("postToInbox", () => {
  it("signs the exact body with the Inbox's headers, so the Inbox would verify it", async () => {
    const { impl, calls } = fakeFetch(200);
    const result = await postToInbox(
      CONFIG,
      { form_type: "support-thread", payload: { thread_id: "t1" } },
      impl,
      () => 1_765_000_000_000,
    );

    expect(result).toEqual({ ok: true, status: 200, id: "sub-1" });
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe(CONFIG.url);
    expect(headers["X-Witus-Source"]).toBe("realestate-witus");
    expect(headers["X-Witus-Timestamp"]).toBe("1765000000");
    expect(headers["X-Witus-Signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(
      inboxVerifies(SECRET, headers["X-Witus-Timestamp"], init.body as string, headers["X-Witus-Signature"]),
    ).toBe(true);

    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      form_type: "support-thread",
      priority: "normal",
      payload: { thread_id: "t1" },
    });
    // The old hand-rolled shape the Inbox never accepted.
    expect(body).not.toHaveProperty("type");
    expect(body).not.toHaveProperty("source");
  });

  it("logs a refusal with the form type and status only, and does not throw", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { impl, calls } = fakeFetch(400, { ok: false });
    const result = await postToInbox(
      CONFIG,
      {
        form_type: "support-thread",
        submitter_email: "agent@example.com",
        submitter_name: "Ama Mensah",
        payload: { thread_id: "t1" },
      },
      impl,
    );

    expect(result).toEqual({ ok: false, reason: "refused", status: 400 });
    // A 4xx is permanent: one request, no retry.
    expect(calls).toHaveLength(1);
    expect(errors).toHaveBeenCalledTimes(1);
    const logged = errors.mock.calls[0].map(String).join(" ");
    expect(logged).toContain("support-thread");
    expect(logged).toContain("400");
    expect(logged).not.toContain("agent@example.com");
    expect(logged).not.toContain("Ama Mensah");
    expect(logged).not.toContain(SECRET);
  });

  it("logs a network failure by error name and does not throw", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const impl = (async () => {
      throw new TypeError("fetch failed for agent@example.com");
    }) as unknown as typeof fetch;
    const result = await postToInbox(CONFIG, { form_type: "support-thread", payload: {} }, impl);

    expect(result).toEqual({ ok: false, reason: "network" });
    const logged = errors.mock.calls[0].map(String).join(" ");
    expect(logged).toContain("TypeError");
    expect(logged).not.toContain("agent@example.com");
  });

  it("does not throw or send when the payload cannot be serialized", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { impl, calls } = fakeFetch(200);
    const result = await postToInbox(
      CONFIG,
      { form_type: "support-thread", payload: { count: BigInt(1) } },
      impl,
    );

    expect(result).toEqual({ ok: false, reason: "unsendable" });
    expect(calls).toHaveLength(0);
    expect(errors.mock.calls[0].map(String).join(" ")).toContain("support-thread");
  });
});

describe("sendToInbox", () => {
  it("is inert while the Inbox env is unset: no request at all", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const result = await sendToInbox({ form_type: "support-thread", payload: {} });
    expect(result).toEqual({ ok: false, reason: "unconfigured" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("posts to INBOX_INGEST_URL as INBOX_SOURCE_SLUG once configured", async () => {
    state.configured = true;
    const { impl, calls } = fakeFetch(200);
    vi.stubGlobal("fetch", impl);
    const result = await sendToInbox({ form_type: "support-thread", payload: {} });
    expect(result.ok).toBe(true);
    expect(calls[0][0]).toBe("https://inbox.example.test/api/ingest");
    expect((calls[0][1].headers as Record<string, string>)["X-Witus-Source"]).toBe(
      "realestate-witus",
    );
  });
});
