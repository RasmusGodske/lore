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
    // A flood of distinct keys must not grow memory without end, nor reset everyone's counts: the oldest keys go, not all of them.
    if (this.events.size > 50_000) for (const k of this.events.keys()) { this.events.delete(k); if (this.events.size <= 45_000) break; }
    return list;
  }

  /** Is there room for one more? Does not count. */
  has(key: string, max: number, windowMs: number): boolean { return this.fresh(key, windowMs).length < Math.max(1, Math.floor(max * this.scale)); }

  /** Count an event; false when it is over the limit (it is still counted, so hammering keeps you out). */
  hit(key: string, max: number, windowMs: number): boolean {
    const list = this.fresh(key, windowMs);
    list.push(Date.now()); this.events.delete(key); this.events.set(key, list); // most recently used last
    return list.length <= Math.max(1, Math.floor(max * this.scale));
  }

  /** Count an event and answer 429 if over. */
  enforce(key: string, max: number, windowMs: number, what = "requests"): void {
    if (!this.hit(key, max, windowMs)) throw tooMany(`too many ${what}; try again in a little while`);
  }
}

/**
 * The key a client's address counts under: an IPv6 client owns a whole /64 (2^64 addresses), so its limits are one bucket, not one per
 * address it cares to use; an IPv4-mapped address is the IPv4 one.
 */
export function ipBucket(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : []; const t = ip.includes("::") && tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...h, ...Array(Math.max(8 - h.length - t.length, 0)).fill("0"), ...t] : h;
  return `${full.slice(0, 4).map((x) => x.toLowerCase().padStart(4, "0")).join(":")}::/64`;
}

export const tooMany = (msg: string) => new TransportError(101, msg, 429);
