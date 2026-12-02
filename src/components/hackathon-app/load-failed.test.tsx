import { afterEach, describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LoadError, getJson, isNotFound } from "@/lib/hackathons/client";
import { LoadFailed } from "./LoadFailed";

// A failed load is shown as a failure with a retry, never as "nothing here",
// and only a 404 counts as "not found".

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
const answer = (status: number, body: unknown) => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
};

/** The LoadError a read failed with. */
const failure = (p: Promise<unknown>): Promise<LoadError> =>
  p.then(
    () => {
      throw new Error("It loaded.");
    },
    (e: LoadError) => e,
  );

describe("reading JSON for a page", () => {
  it("a 404 is not found", async () => {
    answer(404, { message: "No such project." });
    const err = await failure(getJson("/api/projects?id=p-x"));
    expect(err).toBeInstanceOf(LoadError);
    expect(isNotFound(err)).toBe(true);
    expect(err.message).toBe("No such project.");
  });

  it("a server error or no answer is a failure to load, not not-found", async () => {
    answer(500, { message: "Storage is busy." });
    const err = await failure(getJson("/api/projects?id=p-x"));
    expect(err.status).toBe(500);
    expect(isNotFound(err)).toBe(false);
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const offline = await failure(getJson("/api/projects?id=p-x"));
    expect(offline.status).toBe(0);
    expect(isNotFound(offline)).toBe(false);
  });

  it("answers the body when it loads", async () => {
    answer(200, { projects: [] });
    expect(await getJson<{ projects: unknown[] }>("/api/projects?mine=1")).toEqual({
      projects: [],
    });
  });
});

describe("LoadFailed", () => {
  it("says what could not be loaded, why, and offers to try again", () => {
    const html = renderToStaticMarkup(
      <LoadFailed
        what="your hackathons"
        error={new LoadError("Storage is busy.", 503)}
        onRetry={() => {}}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("Could not load your hackathons.");
    expect(html).toContain("Storage is busy.");
    expect(html).toContain("Try again");
  });
});
