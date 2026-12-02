import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

// The terms page says how to delete an account, and what goes and what stays,
// as account-deletion.server.ts does it.

const terms = readFileSync(new URL("../../routes/hackathons.terms.tsx", import.meta.url), "utf8")
  .replace(/\s+/g, " ")
  .replace(/\{" "\}/g, " ");

describe("the terms page on deleting your data", () => {
  it("points to Delete account on the Account page, not only to an email", () => {
    expect(terms).toContain('to="/hackathons/account"');
    expect(terms).toContain("use Delete account");
    expect(terms).not.toContain("To close your account and remove your data, email");
  });

  it("says what is removed and what is kept", () => {
    for (const text of [
      "Every image you uploaded",
      "Projects you own",
      "Your hackathon entries, where the event would still let you withdraw",
      "Your notifications",
      'shown as "Deleted user"',
      "Hackathon entries that have been judged or decided",
      "Comments you wrote",
      "the only organiser of a published hackathon",
    ])
      expect(terms).toContain(text);
  });
});
