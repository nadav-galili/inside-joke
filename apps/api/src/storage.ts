import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/** The API's view of R2: it hands out signed links and never streams faces or videos itself. */
export type Storage = {
  /** A signed PUT the device uploads a JPEG to directly. */
  uploadUrl(key: string): Promise<string>;
  /** A signed link to the file. With `downloadName` the browser saves it under that name. */
  readUrl(key: string, downloadName?: string): Promise<string>;
  exists(key: string): Promise<boolean>;
  remove(key: string): Promise<void>;
};

export type R2Config = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

/** Signed links stay valid this long: enough to upload a selfie or watch and share a video. */
const LINK_SECONDS = 15 * 60;

/**
 * A `Content-Disposition` that saves the file under `name`. Headers are ASCII, so a Hebrew name goes
 * in `filename*` (RFC 5987) and `filename` holds what is left of it for old browsers.
 */
export function attachment(name: string): string {
  // A title is a user's or the writer's text: no quotes, path separators or line breaks. Lone
  // surrogates, which `encodeURIComponent` throws on, become U+FFFD.
  const clean = name
    .replace(/\p{Cs}/gu, '\ufffd')
    .replace(/[\p{Cc}"\\/:*?<>|]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const dot = clean.lastIndexOf('.');
  const extension = dot >= 0 ? clean.slice(dot).replace(/[^\x20-\x7e]/g, '') : '';
  const stem = (dot >= 0 ? clean.slice(0, dot) : clean).replace(/[^\x20-\x7e]/g, '').trim();
  const encoded = encodeURIComponent(clean).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${stem || 'film'}${extension}"; filename*=UTF-8''${encoded}`;
}

export function r2Storage(config: R2Config): Storage {
  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const Bucket = config.bucket;
  return {
    uploadUrl: (key) =>
      getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: key, ContentType: 'image/jpeg' }), {
        expiresIn: LINK_SECONDS,
      }),
    readUrl: (key, downloadName) =>
      getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket,
          Key: key,
          ...(downloadName ? { ResponseContentDisposition: attachment(downloadName) } : {}),
        }),
        { expiresIn: LINK_SECONDS },
      ),
    exists: async (key) => {
      try {
        await s3.send(new HeadObjectCommand({ Bucket, Key: key }));
        return true;
      } catch (e) {
        if ((e as { name?: string }).name === 'NotFound') return false;
        throw e;
      }
    },
    remove: async (key) => {
      await s3.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
  };
}

/** Where a user's own selfie goes. The prefix ties an uploaded key to its owner. */
export const userSelfiePrefix = (userId: string) => `faces/users/${userId}/`;
/** Where a friend's selfie from the invite page goes, before they've become a member. */
export const joinSelfiePrefix = (groupId: string) => `faces/join/${groupId}/`;
export const newSelfieKey = (prefix: string) => `${prefix}${crypto.randomUUID()}.jpg`;
