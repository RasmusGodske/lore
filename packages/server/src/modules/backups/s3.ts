import {
  DeleteObjectCommand, GetObjectCommand, GetObjectLockConfigurationCommand, ListObjectVersionsCommand, PutObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import fs from "node:fs";

export interface S3Settings { endpoint?: string; region?: string; bucket: string; prefix: string; access_key_id: string; secret_access_key: string }

export const clientFor = (s: S3Settings) => new S3Client({
  region: s.region || "us-east-1",
  ...(s.endpoint ? { endpoint: s.endpoint, forcePathStyle: true } : {}),
  credentials: { accessKeyId: s.access_key_id, secretAccessKey: s.secret_access_key },
  requestChecksumCalculation: "WHEN_REQUIRED",
});

export interface LockInfo { enabled: boolean; mode: string | null; days: number | null; years: number | null }

/** What the bucket's object lock is. lore only ever reads this; it never sets or changes it. */
export async function readLock(c: S3Client, bucket: string): Promise<LockInfo> {
  try {
    const r = await c.send(new GetObjectLockConfigurationCommand({ Bucket: bucket }));
    const d = r.ObjectLockConfiguration?.Rule?.DefaultRetention;
    return { enabled: r.ObjectLockConfiguration?.ObjectLockEnabled === "Enabled", mode: d?.Mode ?? null, days: d?.Days ?? null, years: d?.Years ?? null };
  } catch (e: any) {
    if (/ObjectLockConfigurationNotFound|NoSuchObjectLockConfiguration|NotImplemented/.test(`${e?.name} ${e?.Code}`)) return { enabled: false, mode: null, days: null, years: null };
    throw e;
  }
}

export async function putFile(c: S3Client, s: S3Settings, key: string, file: string, lock?: { retainUntil: Date }) {
  const size = fs.statSync(file).size;
  return c.send(new PutObjectCommand({
    Bucket: s.bucket, Key: key, Body: fs.createReadStream(file), ContentLength: size, ContentType: "application/gzip",
    ...(lock ? { ObjectLockMode: "COMPLIANCE" as const, ObjectLockRetainUntilDate: lock.retainUntil } : {}),
  }));
}

export async function getToFile(c: S3Client, bucket: string, key: string, file: string) {
  const r = await c.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  fs.writeFileSync(file, Buffer.from(await r.Body!.transformToByteArray()));
}

export interface Stored { key: string; version: string | null; size: number; modified: Date }

/** Every version of every object under the prefix, newest first. */
export async function listVersions(c: S3Client, bucket: string, prefix: string): Promise<Stored[]> {
  const out: Stored[] = [];
  let keyMarker: string | undefined; let versionMarker: string | undefined;
  for (;;) {
    const r = await c.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: prefix, KeyMarker: keyMarker, VersionIdMarker: versionMarker }));
    for (const v of r.Versions ?? []) if (v.Key) out.push({ key: v.Key, version: v.VersionId && v.VersionId !== "null" ? v.VersionId : null, size: v.Size ?? 0, modified: v.LastModified ?? new Date(0) });
    if (!r.IsTruncated) break;
    keyMarker = r.NextKeyMarker; versionMarker = r.NextVersionIdMarker;
  }
  return out.sort((a, b) => b.modified.getTime() - a.modified.getTime());
}

export const remove = (c: S3Client, bucket: string, key: string, version: string | null) =>
  c.send(new DeleteObjectCommand({ Bucket: bucket, Key: key, ...(version ? { VersionId: version } : {}) }));
