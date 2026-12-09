import type { components } from "@/api-types";

export type Schemas = components["schemas"];
/** A DTO by its class name: responses are generated with an `_Output` suffix, request bodies without. */
export type Dto<N extends string> = N extends keyof Schemas ? Schemas[N] : `${N}_Output` extends keyof Schemas ? Schemas[`${N}_Output`] : never;

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: number | null, message: string) { super(message); }
}

/** The one place the browser talks to the server: same origin, cookie session, and the header that proves the request is ours. */
export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(method !== "GET" ? { "x-lore-csrf": "1" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  if (!res.ok) {
    const err = (json as { error?: { code?: number; message?: string }; error_description?: string } | null);
    throw new ApiError(res.status, err?.error?.code ?? null, err?.error?.message ?? err?.error_description ?? (res.statusText || `HTTP ${res.status}`));
  }
  return json as T;
}

export const get = <T>(path: string) => api<T>("GET", path);
export const post = <T>(path: string, body?: unknown) => api<T>("POST", path, body ?? {});
export const put = <T>(path: string, body?: unknown) => api<T>("PUT", path, body ?? {});
export const patch = <T>(path: string, body?: unknown) => api<T>("PATCH", path, body ?? {});
export const del = <T>(path: string) => api<T>("DELETE", path);

export const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
