import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { UsersService } from "../auth";
import { TransportError } from "../api";
import { randomUrlSafe } from "./oidc";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L

/**
 * First start: while the server has no administrator, it prints a one-time setup code to its
 * log. Whoever can read the log runs the server; entering the code lets them set up the first
 * administrator. It works once and stops working the moment setup is done.
 */
@Injectable()
export class SetupService implements OnModuleInit {
  private readonly log = new Logger("setup");
  private code: string | null = null;
  private readonly tokens = new Map<string, number>();
  private failures: number[] = [];
  private readonly failuresByIp = new Map<string, number[]>();

  constructor(private readonly users: UsersService) {}

  onModuleInit() {
    if (!this.needed()) return;
    this.code = Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join("");
    this.log.log(`Setup code: ${this.code.slice(0, 4)}-${this.code.slice(4)} (open /setup)`);
  }

  needed(): boolean { return this.users.adminCount() === 0; }

  /** The code entered, in whatever case and with whatever dash. Returns a setup token for the browser, valid half an hour. */
  verify(entered: string, ip = ""): string {
    if (!this.needed()) throw new TransportError(102, "not found", 404);
    const now = Date.now();
    // Five wrong codes a minute from one address, and an alarm at thirty from everywhere together: one client cannot keep the others from
    // finishing first start, and a crowd of clients cannot try more than thirty a minute.
    this.failures = this.failures.filter((t) => now - t < 60_000);
    const mine = (this.failuresByIp.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (this.failuresByIp.size > 10_000) this.failuresByIp.clear();
    if (mine.length >= 5 || this.failures.length >= 30) throw new TransportError(101, "too many wrong codes; wait a minute", 429);
    const given = Buffer.from(entered.toUpperCase().replace(/[^A-Z0-9]/g, "").padEnd(8, "-"));
    const want = Buffer.from(this.code ?? "x".repeat(8));
    if (given.length !== want.length || !timingSafeEqual(given, want) || !this.code) {
      this.failures.push(now); mine.push(now); this.failuresByIp.set(ip, mine);
      throw new TransportError(101, "that is not the setup code", 401);
    }
    const token = randomUrlSafe(32);
    this.tokens.set(token, now + 30 * 60_000);
    return token;
  }

  valid(token: string | undefined): boolean {
    if (!token || !this.needed()) return false;
    const until = this.tokens.get(token);
    return !!until && until > Date.now();
  }

  /** Setup is done: the code and every setup token stop working. */
  finished() { this.code = null; this.tokens.clear(); }
}
