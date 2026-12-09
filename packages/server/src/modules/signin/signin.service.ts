import { Injectable, Logger } from "@nestjs/common";
import { ActivityService } from "../activity";
import { UsersService, WebSessionsService } from "../auth";
import { SettingsService } from "../settings";
import { badRequest } from "../api";
import { Method, MethodsService } from "./methods.service";
import { discover } from "../auth";
import { authorizationUrl, completeLogin, randomUrlSafe } from "./oidc";

export type Purpose = "signin" | "test" | "setup";

interface Attempt {
  methodId: string; purpose: Purpose; verifier: string; nonce: string; redirectUri: string; returnTo: string;
  expectEmail?: string; expires: number;
  /** Held by the browser that started this sign-in, so a code someone else obtained cannot be fed to another person's browser. */
  binding: string;
}

export type Outcome =
  | { kind: "signed-in"; cookie: string; expires: Date; returnTo: string }
  | { kind: "tested"; email: string; methodId: string }
  | { kind: "setup-done"; cookie: string; expires: Date; returnTo: string }
  | { kind: "refused"; email: string; method: string }
  | { kind: "setup-mismatch"; email: string }
  | { kind: "failed"; message: string };

/** A same-site path to go back to after signing in; anything else becomes "/". */
export function safeReturn(v: unknown): string {
  return typeof v === "string" && /^\/(?![/\\])[\x21-\x7e]*$/.test(v) ? v : "/";
}

/** Starting and finishing a sign-in with an OpenID Connect provider. */
@Injectable()
export class SigninService {
  private readonly log = new Logger(SigninService.name);
  private readonly attempts = new Map<string, Attempt>();

  constructor(
    private readonly methods: MethodsService, private readonly users: UsersService, private readonly web: WebSessionsService,
    private readonly activity: ActivityService, private readonly settings: SettingsService,
  ) {}

  /** The address this server is reached at: the public_url setting, else what the request says. */
  baseUrl(req: { protocol: string; headers: Record<string, unknown> }): string {
    const set = this.settings.get<string>("server.public_url");
    if (set) return set.replace(/\/+$/, "");
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost").split(",")[0].trim();
    const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol).split(",")[0].trim();
    return `${proto}://${host}`;
  }

  async begin(a: { method: Method; purpose: Purpose; baseUrl: string; returnTo: string; expectEmail?: string }): Promise<{ url: string; binding: string }> {
    const doc = await discover(a.method).catch((e) => { throw badRequest(`${a.method.name}: ${e.message}`); });
    const state = randomUrlSafe(24); const nonce = randomUrlSafe(24); const verifier = randomUrlSafe(48);
    const redirectUri = `${a.baseUrl}/auth/callback`;
    this.sweep();
    const binding = randomUrlSafe(16);
    this.attempts.set(state, { binding, methodId: a.method.id, purpose: a.purpose, verifier, nonce, redirectUri, returnTo: a.returnTo, expectEmail: a.expectEmail, expires: Date.now() + 10 * 60_000 });
    return { url: authorizationUrl(doc, a.method, { redirectUri, state, nonce, verifier, loginHint: a.expectEmail }), binding };
  }

  async finish(q: { code?: string; state?: string; error?: string }, ip: string, binding: string | undefined): Promise<Outcome> {
    this.sweep();
    const at = q.state ? this.attempts.get(q.state) : undefined;
    if (q.state) this.attempts.delete(q.state); // one use
    if (!at || !binding || at.binding !== binding) return { kind: "failed", message: "this sign-in has expired or was not started in this browser; try again" };
    const method = this.methods.get(at.methodId);
    if (!method) return { kind: "failed", message: "that sign-in method no longer exists" };
    if (q.error || !q.code) return { kind: "failed", message: `${method.name} did not sign you in (${q.error ?? "no code"})` };
    let who;
    try { who = await completeLogin(await discover(method), method, { code: q.code, redirectUri: at.redirectUri, verifier: at.verifier, nonce: at.nonce }); }
    catch (e) {
      this.log.warn(`sign-in with ${method.id} failed: ${e instanceof Error ? e.message : String(e)}`);
      this.activity.record({ kind: "sign-in-refused", method: method.id, ip, ok: false, detail: `the provider's answer could not be verified: ${e instanceof Error ? e.message : String(e)}` });
      return { kind: "failed", message: `${method.name}'s answer could not be verified` };
    }
    const email = who.email;
    const refuse = (reason: string): Outcome => {
      this.activity.record({ kind: "sign-in-refused", email, method: method.id, ip, ok: false, detail: reason });
      return { kind: "refused", email, method: method.name };
    };
    if (!email || !who.email_verified) return refuse("the provider gave no verified email address");

    if (at.purpose === "test") {
      this.activity.record({ kind: "sign-in", email, method: method.id, ip, detail: "test sign-in" });
      return { kind: "tested", email, methodId: method.id };
    }
    if (at.purpose === "setup") {
      if (this.users.adminCount() > 0) return { kind: "failed", message: "setup is already done" };
      if (email !== at.expectEmail) return { kind: "setup-mismatch", email };
      const user = this.users.byEmail(email) ?? this.users.createPerson(email, true);
      if (!user.is_admin) this.users.update(user.id, { admin: true });
      this.activity.record({ kind: "setup", user_id: user.id, email, method: method.id, ip, detail: "first administrator" });
      this.activity.record({ kind: "sign-in", user_id: user.id, email, method: method.id, ip });
      const s = this.web.start(user.id, method.id, ip);
      return { kind: "setup-done", cookie: s.cookie, expires: s.expires, returnTo: "/" };
    }

    const user = this.users.byEmail(email);
    if (!user || user.kind !== "person") return refuse("not on the list of people");
    if (user.disabled_at) return refuse("the person is disabled");
    const allowed = this.settings.get<string[]>("signing_in.allowed_domains") ?? [];
    if (allowed.length && !allowed.includes(email.split("@")[1])) return refuse(`the domain ${email.split("@")[1]} is not allowed`);
    this.activity.record({ kind: "sign-in", user_id: user.id, email, method: method.id, ip });
    const s = this.web.start(user.id, method.id, ip);
    return { kind: "signed-in", cookie: s.cookie, expires: s.expires, returnTo: at.returnTo };
  }

  private sweep() { const t = Date.now(); for (const [k, v] of this.attempts) if (v.expires < t) this.attempts.delete(k); }
}
