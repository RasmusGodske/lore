import { Logger } from "@nestjs/common";
import { randomBytes } from "node:crypto";

/**
 * When the server itself is in trouble (Docker, git, the disk), the caller is told only that, with a reference. The detail (paths of the data
 * directory, git's and Docker's own words) goes to the log under that reference, because the caller may be an agent reading what an attacker
 * wrote, and may have nothing to do with the server's administration.
 */
export function serverTrouble(error: unknown, log: Logger, where = "request"): string {
  const reference = randomBytes(4).toString("hex");
  // A TransportError's own message is a generic label; what went wrong is in its response body.
  const body = typeof error === "object" && error && "getResponse" in error ? ((error as { getResponse(): { error?: { message?: string } } }).getResponse()?.error?.message) : undefined;
  const detail = body ?? (error instanceof Error ? error.message : String(error));
  log.error(`server trouble during ${where}, reference ${reference}: ${detail}`, error instanceof Error ? error.stack : undefined);
  return `the server could not complete this; ask an administrator (reference ${reference})`;
}
