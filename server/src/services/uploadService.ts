import crypto from 'node:crypto';
import { config } from '../config';
import { HttpError } from '../lib/errors';
import { authorize, type Actor } from '../lib/permissions';
import { storage, UPLOAD_NAME_RE, UPLOAD_PREFIX } from '../storage';

interface Sniffed {
  ext: 'jpg' | 'png' | 'webp';
  contentType: string;
}

/** Identifies JPEG / PNG / WebP by magic bytes — the client's filename and MIME type are ignored. */
export function sniffImage(buf: Buffer): Sniffed | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length >= 8 && png.every((b, i) => buf[i] === b)) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
}

export interface UploadResult {
  path: string;
  name: string;
  contentType: string;
  size: number;
}

export async function storeImage(actor: Actor, file: { buffer: Buffer; size: number } | undefined): Promise<UploadResult> {
  authorize(actor, 'uploads.create');
  if (!file) throw new HttpError(400, 'FILE_REQUIRED', 'A file is required (multipart field "file")');
  if (file.size === 0 || file.buffer.length === 0) throw new HttpError(400, 'EMPTY_FILE', 'The uploaded file is empty');
  if (file.buffer.length > config.uploadMaxBytes) throw new HttpError(413, 'FILE_TOO_LARGE', 'Images are limited to 5 MB');
  const sniffed = sniffImage(file.buffer);
  if (!sniffed) throw new HttpError(400, 'UNSUPPORTED_FILE_TYPE', 'Only JPEG, PNG and WebP images are accepted');
  const name = `${crypto.randomUUID()}.${sniffed.ext}`;
  await storage.put(name, file.buffer, sniffed.contentType, actor.id);
  return { path: UPLOAD_PREFIX + name, name, contentType: sniffed.contentType, size: file.buffer.length };
}

/** Throws 400 UPLOAD_NOT_FOUND unless `uploadPath` names an existing stored image. */
export async function assertUploadExists(uploadPath: string): Promise<void> {
  const name = uploadPath.startsWith(UPLOAD_PREFIX) ? uploadPath.slice(UPLOAD_PREFIX.length) : '';
  if (!UPLOAD_NAME_RE.test(name) || !(await storage.exists(name))) {
    throw new HttpError(400, 'UPLOAD_NOT_FOUND', 'The referenced image does not exist; upload it first');
  }
}

export async function readImage(name: string) {
  if (!UPLOAD_NAME_RE.test(name)) throw new HttpError(404, 'NOT_FOUND', 'File not found');
  const file = await storage.get(name);
  if (!file) throw new HttpError(404, 'NOT_FOUND', 'File not found');
  return file;
}
