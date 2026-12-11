import type { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export const OBJECT_URL_PREFIX = "/api/objects/";

const DEFAULT_CACHE_CONTROL = "public, max-age=31536000, immutable";

// Must name a bucket that exists on the storage branch behind
// AWS_ENDPOINT_URL_S3. The Rocko Neon project's storage branch has a single
// bucket, "uploads", and credentials are project-scoped, so this must point at
// the Rocko endpoint (see render.yaml) — the old Cortardo endpoint has
// "waitimo-uploads"/"cortardo-uploads" and rejects Rocko credentials.
//
// Production can supply dedicated `<NAME>_PROD` values; they win when set and
// fall back to the regular names so existing deployments keep working.
function storageEnv(name: string): string | undefined {
  const prod = process.env.NODE_ENV === "production" ? process.env[`${name}_PROD`] : undefined;
  return prod || process.env[name];
}

function bucketName(): string {
  return storageEnv("NEON_STORAGE_BUCKET") || "uploads";
}

export function isObjectStorageConfigured(): boolean {
  return Boolean(
    storageEnv("AWS_ENDPOINT_URL_S3") &&
      storageEnv("AWS_ACCESS_KEY_ID") &&
      storageEnv("AWS_SECRET_ACCESS_KEY"),
  );
}

let client: S3Client | null = null;

function getClient(): S3Client {
  if (!client) {
    if (!isObjectStorageConfigured()) {
      throw new Error(
        "Neon Object Storage is not configured. Set AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and NEON_STORAGE_BUCKET (or their _PROD variants).",
      );
    }
    client = new S3Client({
      region: storageEnv("AWS_REGION") || "eu-central-1",
      endpoint: storageEnv("AWS_ENDPOINT_URL_S3"),
      credentials: {
        accessKeyId: storageEnv("AWS_ACCESS_KEY_ID")!,
        secretAccessKey: storageEnv("AWS_SECRET_ACCESS_KEY")!,
      },
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
    });
  }
  return client;
}

function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === "NoSuchKey" || e?.name === "NotFound" || e?.$metadata?.httpStatusCode === 404;
}

function isMissingBucket(err: unknown): boolean {
  const e = err as { name?: string; message?: string };
  return e?.name === "NoSuchBucket" || /NoSuchBucket|specified bucket does not exist/i.test(e?.message || "");
}

function missingBucketError(err: unknown): Error & { status: number; publicMessage: string } {
  const cause = err as Error;
  const error = new Error(
    `Uploads failed because NEON_STORAGE_BUCKET="${bucketName()}" does not exist on the storage branch behind AWS_ENDPOINT_URL_S3. Point NEON_STORAGE_BUCKET at an existing bucket (the Rocko project's branch uses "uploads"). Cause: ${cause?.message || err}`,
  ) as Error & { status: number; publicMessage: string };
  error.status = 503;
  error.publicMessage = `Upload failed: the object storage bucket "${bucketName()}" does not exist.`;
  return error;
}

function normalizePathname(pathname: string): string {
  const cleaned = pathname.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = cleaned
    .split("/")
    .filter((segment) => segment && segment !== "." && segment !== "..");
  return segments.join("/");
}

function pathnameFromUrl(url: string): string | null {
  let value = url;
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      return null;
    }
  }
  if (!value.startsWith(OBJECT_URL_PREFIX)) return null;
  const raw = value.slice(OBJECT_URL_PREFIX.length).split(/[?#]/)[0];
  try {
    return normalizePathname(decodeURIComponent(raw));
  } catch {
    return normalizePathname(raw);
  }
}

export async function uploadBlob(options: {
  pathname: string;
  body: string | Buffer;
  contentType?: string;
}): Promise<{ url: string; pathname: string }> {
  const pathname = normalizePathname(options.pathname);
  if (!pathname) throw new Error("A non-empty pathname is required");

  const data = Buffer.isBuffer(options.body)
    ? options.body
    : Buffer.from(options.body, "utf8");

  await getClient()
    .send(
      new PutObjectCommand({
        Bucket: bucketName(),
        Key: pathname,
        Body: data,
        ContentType: options.contentType || "application/octet-stream",
        CacheControl: DEFAULT_CACHE_CONTROL,
      }),
    )
    .catch((err: unknown) => {
      if (isMissingBucket(err)) throw missingBucketError(err);
      throw err;
    });

  return { url: `${OBJECT_URL_PREFIX}${pathname}`, pathname };
}

export function blobPathname(url: string): string | null {
  return pathnameFromUrl(url);
}

export async function deleteBlob(url: string): Promise<void> {
  if (!url) return;

  const pathname = pathnameFromUrl(url);
  if (!pathname) return;

  try {
    await getClient().send(
      new DeleteObjectCommand({ Bucket: bucketName(), Key: pathname }),
    );
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
}

export async function deleteOwnedBlob(url: string, prefix: string): Promise<void> {
  const pathname = pathnameFromUrl(url);
  if (!pathname || !pathname.startsWith(prefix)) return;
  await deleteBlob(url);
}

export type StoredObjectStream = {
  body: Readable;
  contentType: string;
  contentLength?: number;
  etag?: string;
  cacheControl?: string;
};

export async function getBlob(pathname: string): Promise<StoredObjectStream | null> {
  const key = normalizePathname(pathname);
  if (!key) return null;

  try {
    const result = await getClient().send(
      new GetObjectCommand({ Bucket: bucketName(), Key: key }),
    );
    if (!result.Body) return null;
    return {
      body: result.Body as Readable,
      contentType: result.ContentType ?? "application/octet-stream",
      contentLength: result.ContentLength,
      etag: result.ETag,
      cacheControl: result.CacheControl,
    };
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}
