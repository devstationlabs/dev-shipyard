import { describe, expect, test } from "bun:test";
import { sendUpload, UploadPendingError, UploadRefused } from "./pending-uploads";

// How an upload after publishing is retried and classified. The listing is
// already on chain (gas spent), so a failure that would pass on its own must
// be retried, and one that never will must not leave a "Finish upload"
// button that always fails.

const reply = (status: number, body: Record<string, unknown> = {}) =>
  Response.json({ ok: status < 400, ...body }, { status });
const noSleep = async () => {};

function sequence(...answers: Array<Response | Error>) {
  let i = 0;
  const send = async () => {
    const a = answers[Math.min(i++, answers.length - 1)];
    if (a instanceof Error) throw a;
    return a.clone();
  };
  return { send, calls: () => i };
}

describe("sendUpload", () => {
  test("succeeds first time without retrying", async () => {
    const s = sequence(reply(200));
    await sendUpload(s.send, { sleep: noSleep });
    expect(s.calls()).toBe(1);
  });

  test("retries a node that has not seen the publish block yet", async () => {
    const s = sequence(
      reply(404, { reason: "no_listing", message: "No such listing." }),
      reply(200),
    );
    await sendUpload(s.send, { sleep: noSleep });
    expect(s.calls()).toBe(2);
  });

  test("retries server trouble and network drops", async () => {
    const s = sequence(
      new TypeError("Failed to fetch"),
      reply(503, { reason: "chain_unreachable" }),
      reply(200),
    );
    await sendUpload(s.send, { sleep: noSleep });
    expect(s.calls()).toBe(3);
  });

  test("gives up after the last attempt with the server's own reason", async () => {
    const s = sequence(reply(503, { reason: "storage_failed", message: "Could not save." }));
    const err = await sendUpload(s.send, { sleep: noSleep, attempts: 3 }).catch((e) => e);
    expect(s.calls()).toBe(3);
    expect(err).toBeInstanceOf(UploadRefused);
    expect(err.reason).toBe("storage_failed");
    expect(err.permanent).toBe(false);
  });

  test("does not retry a refusal that cannot change, and marks it permanent", async () => {
    for (const reason of ["hash_mismatch", "invalid_files"]) {
      const s = sequence(reply(409, { reason, message: "No." }));
      const err = await sendUpload(s.send, { sleep: noSleep }).catch((e) => e);
      expect(s.calls()).toBe(1);
      expect(err.permanent).toBe(true);
    }
  });

  test("'not the creator' stays finishable: it may be a sign-in from another wallet", async () => {
    const s = sequence(reply(403, { reason: "not_creator", message: "Only the creator." }));
    const err = await sendUpload(s.send, { sleep: noSleep }).catch((e) => e);
    expect(s.calls()).toBe(1);
    expect(err.permanent).toBe(false);
  });

  test("missing storage is not retried: it only spends the upload allowance", async () => {
    const s = sequence(reply(503, { reason: "storage_unavailable" }));
    await sendUpload(s.send, { sleep: noSleep }).catch(() => {});
    expect(s.calls()).toBe(1);
  });

  test("a declined signature is not retried in a loop, but stays finishable", async () => {
    const s = sequence(reply(401, { reason: "no_grant", message: "Sign once." }));
    const err = await sendUpload(s.send, { sleep: noSleep }).catch((e) => e);
    expect(s.calls()).toBe(1);
    expect(err.permanent).toBe(false);
  });
});

describe("UploadPendingError", () => {
  test("only promises a saved copy when one was saved", () => {
    expect(new UploadPendingError(3, "x", true).message).toContain("Finish upload");
    const unsaved = new UploadPendingError(3, "x", false).message;
    expect(unsaved).not.toContain("saved in this browser");
    expect(unsaved).not.toContain("publish");
  });
});
