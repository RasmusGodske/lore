import { Injectable } from "@nestjs/common";
import { TransportError } from "./errors";

/**
 * Counts events per key in a sliding window, in memory (one server, one process). Used to slow guessing at the doors that face the
 * internet: sign-in, the setup code, client registration, the token endpoint, bad credentials. A limit is `max` events in `windowMs`.
 * `LORE_RATE_LIMIT_SCALE` scales every limit (a test stack sets it up or down; leave it alone otherwise).
 */
@Injectable()
export class RateLimiter {
  private readonly events = new Map<string, number[]>();
  private readonly scale = Number(process.env.LORE_RATE_LIMIT_SCALE ?? 1) || 1;

  private fresh(key: string, windowMs: number): number[] {
    const cutoff = Date.now() - windowMs;
    const list = (this.events.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.events.set(key, list); else this.events.delete(key);
    if (this.events.size > 50_000) this.events.clear(); // a flood of distinct keys must not grow memory without end
    return list;
  }

  /** Is there room for one more? Does not count. */
  has(key: string, max: number, windowMs: number): boolean { return this.fresh(key, windowMs).length < Math.max(1, Math.floor(max * this.scale)); }

  /** Count an event; false when it is over the limit (it is still counted, so hammering keeps you out). */
  hit(key: string, max: number, windowMs: number): boolean {
    const list = this.fresh(key, windowMs);
    list.push(Date.now()); this.events.set(key, list);
    return list.length <= Math.max(1, Math.floor(max * this.scale));
  }

  /** Count an event and answer 429 if over. */
  enforce(key: string, max: number, windowMs: number, what = "requests"): void {
    if (!this.hit(key, max, windowMs)) throw tooMany(`too many ${what}; try again in a little while`);
  }
}

export const tooMany = (msg: string) => new TransportError(101, msg, 429);
