// Photo storage in any S3-compatible service (SeaweedFS locally, a Railway Bucket in production).
// Without S3_* settings, photos stay in the database as data URLs.
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3';
import crypto from 'crypto';
import type { Readable } from 'stream';

const {
  S3_ENDPOINT,
  S3_BUCKET,
  S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY,
  S3_REGION = 'us-east-1',
  S3_FORCE_PATH_STYLE = 'true'
} = process.env;

export const storageEnabled = Boolean(S3_ENDPOINT);

const URL_PREFIX = '/api/photos/';
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
const KEY = /^[0-9a-f-]{36}\.(jpeg|png|webp)$/;

let client: S3Client;

function s3(): S3Client {
  client ||= new S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION,
    forcePathStyle: S3_FORCE_PATH_STYLE !== 'false',
    credentials: { accessKeyId: S3_ACCESS_KEY_ID!, secretAccessKey: S3_SECRET_ACCESS_KEY! },
    // some S3-compatible servers reject the newer optional checksums
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED'
  });
  return client;
}

// Checks the settings and creates the bucket if needed; waits while storage starts up.
export async function prepareStorage(): Promise<void> {
  if (!storageEnabled) return;
  if (!S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
    throw new Error('S3_ENDPOINT is set, so S3_BUCKET and both S3 keys are required.');
  }
  for (let attempt = 1; ; attempt++) {
    try {
      try {
        await s3().send(new HeadBucketCommand({ Bucket: S3_BUCKET }));
      } catch (err: any) {
        if (err?.$metadata?.httpStatusCode !== 404) throw err;
        await s3().send(new CreateBucketCommand({ Bucket: S3_BUCKET }));
      }
      return;
    } catch (err) {
      if (attempt >= 15) throw err;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

// Only real JPEG, PNG or WebP uploads are accepted (no SVG or HTML).
export function isBadPhoto(value: string): boolean {
  return value.startsWith('data:') && !DATA_URL.test(value);
}

// Turns an uploaded data URL into a stored file and returns the address to save.
export async function savePhoto(value: string): Promise<string> {
  const match = DATA_URL.exec(value);
  if (!match || !storageEnabled) return value;

  const [, type, base64] = match;
  const key = `${crypto.randomUUID()}.${type}`;
  await s3().send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      Body: Buffer.from(base64, 'base64'),
      ContentType: `image/${type}`
    })
  );
  return URL_PREFIX + key;
}

export async function readPhoto(key: string) {
  if (!storageEnabled || !KEY.test(key)) return null;
  try {
    const file = await s3().send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
    return { body: file.Body as Readable, type: `image/${key.split('.').pop()}` };
  } catch (err: any) {
    if (err?.$metadata?.httpStatusCode === 404) return null;
    throw err;
  }
}

export async function deletePhoto(url: string): Promise<void> {
  const key = url.startsWith(URL_PREFIX) ? url.slice(URL_PREFIX.length) : '';
  if (!storageEnabled || !KEY.test(key)) return;
  await s3().send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: key }));
}
