/** Subject: the sliding-window limiter the public doors use (spec 04, "Rate limits"). Tier: isolated. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RateLimiter, ipBucket } from "./rate-limiter";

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

  it("(N5) counts an IPv6 client's whole /64 as one, and an IPv4-mapped address as the IPv4 one", () => {
    assert.equal(ipBucket("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), ipBucket("2001:db8:1:2::1"));
    assert.equal(ipBucket("2001:db8:1:2:aaaa::1"), ipBucket("2001:0DB8:1:2:0:0:0:9"));
    assert.notEqual(ipBucket("2001:db8:1:2::1"), ipBucket("2001:db8:1:3::1"));
    assert.equal(ipBucket("::ffff:198.51.100.7"), "198.51.100.7");
    assert.equal(ipBucket("198.51.100.7"), "198.51.100.7");
    const l = new RateLimiter();
    for (let i = 0; i < 20; i++) l.hit(`a:${ipBucket(`2001:db8:9:9:${i}::1`)}`, 5, 60_000);
    assert.equal(l.has(`a:${ipBucket("2001:db8:9:9::7")}`, 5, 60_000), false, "rotating addresses inside a /64 does not escape the limit");
  });

  it("(N5) at the cap forgets the oldest keys, not everyone's counts", () => {
    const l = new RateLimiter();
    for (let i = 0; i < 3; i++) l.hit("victim", 3, 600_000);
    for (let i = 0; i < 50_100; i++) l.hit(`flood-${i}`, 1, 600_000);
    assert.equal(l.has("flood-50099", 1, 600_000), false, "recent keys keep their counts");
    assert.equal(l.has("flood-0", 1, 600_000), true, "the oldest were dropped");
  });
});
