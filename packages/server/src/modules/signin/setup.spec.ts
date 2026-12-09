/**
 * Subject: first-start setup as promised by signin/README.md. Tier: isolated.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SetupService } from "./setup.service";

const fakeUsers = (admins: number) => ({ adminCount: () => admins }) as never;
const codeOf = (s: SetupService) => (s as unknown as { code: string }).code;
const says = (n: number) => (e: any) => e.getStatus?.() === n;

describe("first-start setup", () => {
  it("makes a code only while there is no administrator", () => {
    const none = new SetupService(fakeUsers(0)); none.onModuleInit();
    assert.match(codeOf(none), /^[A-HJKMNP-Z2-9]{8}$/);
    const some = new SetupService(fakeUsers(1)); some.onModuleInit();
    assert.equal(codeOf(some), null);
    assert.throws(() => some.verify("ABCDEFGH"), says(404));
  });

  it("accepts the code in any case, with or without the dash, and hands out a token that works once setup is open", () => {
    const s = new SetupService(fakeUsers(0)); s.onModuleInit();
    const c = codeOf(s);
    const token = s.verify(`${c.slice(0, 4).toLowerCase()}-${c.slice(4)}`);
    assert.equal(s.valid(token), true);
    assert.equal(s.valid("nope"), false);
    assert.equal(s.valid(undefined), false);
  });

  it("(21) locks an address out after five wrong codes, and only that address: nobody can lock first start out for everyone", () => {
    const s = new SetupService(fakeUsers(0)); s.onModuleInit();
    for (let i = 0; i < 5; i++) assert.throws(() => s.verify("AAAAAAAA", "198.51.100.1"), says(401));
    assert.throws(() => s.verify(codeOf(s), "198.51.100.1"), says(429)); // the guesser waits, even with the right code
    assert.ok(s.verify(codeOf(s), "198.51.100.2"), "someone else, with the right code, gets in");
  });

  it("(21) raises an alarm for everyone together at thirty wrong codes a minute, from however many addresses", () => {
    const s = new SetupService(fakeUsers(0)); s.onModuleInit();
    for (let i = 0; i < 30; i++) assert.throws(() => s.verify("AAAAAAAA", `203.0.113.${i}`), says(401));
    assert.throws(() => s.verify("AAAAAAAA", "203.0.113.200"), says(429));
  });

  it("stops working when setup is finished", () => {
    const s = new SetupService(fakeUsers(0)); s.onModuleInit();
    const token = s.verify(codeOf(s));
    s.finished();
    assert.equal(s.valid(token), false);
    assert.throws(() => s.verify("AAAAAAAA"), says(401));
  });
});
