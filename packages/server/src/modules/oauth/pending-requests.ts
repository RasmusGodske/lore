import { Injectable } from "@nestjs/common";
import { randomBytes } from "node:crypto";

const randomUrlSafe = (bytes: number) => randomBytes(bytes).toString("base64url");

export interface PendingRequest { id: string; clientId: string; redirectUri: string; challenge: string; state: string | null; userId: string; expires: number }

/** Authorization requests waiting for a person's decision. Held in memory for ten minutes; a restart just asks again. */
@Injectable()
export class PendingRequests {
  private readonly map = new Map<string, PendingRequest>();
  add(r: Omit<PendingRequest, "id" | "expires">): PendingRequest {
    const t = Date.now();
    for (const [k, v] of this.map) if (v.expires < t) this.map.delete(k);
    if (this.map.size >= 5_000) this.map.delete(this.map.keys().next().value!);
    const p = { ...r, id: randomUrlSafe(24), expires: t + 10 * 60_000 };
    this.map.set(p.id, p);
    return p;
  }
  get(id: string): PendingRequest | undefined { const p = this.map.get(id); return p && p.expires > Date.now() ? p : undefined; }
  take(id: string): PendingRequest | undefined { const p = this.get(id); this.map.delete(id); return p; }
}

/** What counts as a place an app may be sent back to: https, a loopback address over http, or an app's own scheme. */
export function validRedirectUri(u: string): boolean {
  let url: URL;
  try { url = new URL(u); } catch { return false; }
  if (url.hash) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !["javascript:", "data:", "file:", "vbscript:", "blob:"].includes(url.protocol);
}

export const redirectWith = (uri: string, params: Record<string, string | null>) => {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== null) u.searchParams.set(k, v);
  return u.toString();
};
