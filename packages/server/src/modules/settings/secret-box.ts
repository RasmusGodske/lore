import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Encryption of secrets at rest (AES-256-GCM). The key comes from LORE_SECRET_KEY, or from a file
 * in the data directory generated on first use. The key is never part of a backup (see spec 04):
 * a restore without it comes up with the secrets marked "needs re-entering".
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(dataDir: string, envKey?: string) {
    if (envKey) this.key = createHash("sha256").update(envKey).digest();
    else {
      const file = path.join(dataDir, "secret.key");
      if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600 });
      this.key = createHash("sha256").update(fs.readFileSync(file, "utf8").trim()).digest();
    }
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return ["enc1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
  }

  /** The plain text, or null when this key cannot open it. */
  open(sealed: string): string | null {
    const [tag, iv, auth, ct] = sealed.split(":");
    if (tag !== "enc1" || !iv || !auth || !ct) return null;
    try {
      const d = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64"));
      d.setAuthTag(Buffer.from(auth, "base64"));
      return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
    } catch { return null; }
  }
}
