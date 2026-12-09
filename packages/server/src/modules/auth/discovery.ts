/** Reading an OpenID Connect provider's discovery document: shared by sign-in methods and gateways. */
/** What lore needs to know about an OpenID Connect provider, read from its discovery document. */
export interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  token_endpoint_auth_methods_supported?: string[];
}

export interface ProviderConfig {
  issuer: string;
  client_id: string;
  client_secret: string;
  /** Where lore itself reaches the provider, when that differs from the address people use (the issuer). */
  internal_address?: string | null;
}

const trim = (u: string) => u.replace(/\/+$/, "");

/** Server-to-server address of an endpoint the provider published under its public issuer address. */
export function reach(url: string, p: Pick<ProviderConfig, "issuer" | "internal_address">): string {
  if (!p.internal_address) return url;
  const issuer = trim(p.issuer);
  return url.startsWith(issuer) ? trim(p.internal_address) + url.slice(issuer.length) : url;
}

const cache = new Map<string, { at: number; doc: Discovery }>();

export async function discover(p: Pick<ProviderConfig, "issuer" | "internal_address">, fresh = false): Promise<Discovery> {
  const key = `${p.issuer}|${p.internal_address ?? ""}`;
  const hit = cache.get(key);
  if (hit && !fresh && Date.now() - hit.at < 600_000) return hit.doc;
  const url = reach(`${trim(p.issuer)}/.well-known/openid-configuration`, p);
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) }).catch((e) => { throw new Error(`could not reach ${url}: ${e.message}`); });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const doc = (await res.json()) as Discovery;
  if (trim(doc.issuer ?? "") !== trim(p.issuer)) throw new Error(`the provider says its issuer is ${doc.issuer}, not ${p.issuer}`);
  for (const f of ["authorization_endpoint", "token_endpoint", "jwks_uri"] as const) if (!doc[f]) throw new Error(`the provider's discovery document has no ${f}`);
  cache.set(key, { at: Date.now(), doc });
  return doc;
}

