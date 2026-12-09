/** Subject: the sliding-window limiter the public doors use (spec 04, "Rate limits"). Tier: isolated. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RateLimiter } from "./rate-limiter";

describe("rate limiter", () => {
  it("allows a limit's worth in the window, then says no, and keeps saying no while hammered", () => {
    const l = new RateLimiter();
    for (let i = 0; i < 3; i++) assert.equal(l.hit("k", 3, 60_000), true);
    assert.equal(l.hit("k", 3, 60_000), false);
    assert.equal(l.has("k", 3, 60_000), false);
  });
  it("keeps one key's count apart from another's", () => {
    const l = new RateLimiter();
    for (let i = 0; i < 5; i++) l.hit("a", 2, 60_000);
    assert.equal(l.has("a", 2, 60_000), false);
    assert.equal(l.has("b", 2, 60_000), true);
  });
  it("forgets events older than the window", async () => {
    const l = new RateLimiter();
    l.hit("w", 1, 30); l.hit("w", 1, 30);
    assert.equal(l.has("w", 1, 30), false);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(l.has("w", 1, 30), true);
  });
  it("answers 429 from enforce", () => {
    const l = new RateLimiter();
    l.enforce("e", 1, 60_000);
    assert.throws(() => l.enforce("e", 1, 60_000, "attempts"), (e: any) => e.getStatus() === 429 && /attempts/.test(JSON.stringify(e.getResponse())));
  });
});
