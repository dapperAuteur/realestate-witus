import { beforeEach, describe, expect, it, vi } from "vitest";

// createThread's Inbox call, without a database: the transaction is stubbed so the test
// checks only what is handed to the sender. Before this file the call was
// sendToInbox("support.thread.created", {...}): no form_type, so the Inbox would have
// answered 400 even with the right headers.

const sent: unknown[] = [];

vi.mock("@/db", () => ({
  db: () => {
    throw new Error("no database in this unit test");
  },
  withTx: async () => ({ ok: true, data: { threadId: "thread-1" } }),
}));
vi.mock("@/lib/media/cloudinary", () => ({ deliveryUrl: () => "" }));
vi.mock("@/lib/witus-inbox", () => ({
  sendToInbox: async (submission: unknown) => {
    sent.push(submission);
    return { ok: false, reason: "unconfigured" };
  },
}));

const { createThread } = await import("./support");

beforeEach(() => {
  sent.length = 0;
});

describe("createThread and the WitUS Inbox", () => {
  it("sends a support-thread submission with ids only, no name or email", async () => {
    const result = await createThread({
      tenantId: "tenant-1",
      userId: "user-1",
      subject: "Embed is blank",
      category: "bug",
      body: "The listing embed shows nothing on our site.",
    });

    expect(result).toEqual({ ok: true, data: { threadId: "thread-1" } });
    expect(sent).toEqual([
      {
        form_type: "support-thread",
        priority: "normal",
        payload: { thread_id: "thread-1", tenant_id: "tenant-1", category: "bug" },
      },
    ]);
  });

  it("does not send when the thread is refused before saving", async () => {
    const result = await createThread({
      tenantId: "tenant-1",
      userId: "user-1",
      subject: "   ",
      category: "bug",
      body: "x",
    });
    expect(result.ok).toBe(false);
    expect(sent).toHaveLength(0);
  });
});
