import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { prisma } from '../db';

export interface StoredFile {
  data: Buffer;
  contentType: string;
  size: number;
}

/** Storage driver interface — swap DB blobs for the filesystem (or S3) without touching callers. */
export interface StorageDriver {
  put(name: string, data: Buffer, contentType: string, ownerId?: string): Promise<void>;
  get(name: string): Promise<StoredFile | null>;
  exists(name: string): Promise<boolean>;
  remove(name: string): Promise<void>;
}

/** Stores images in the UploadBlob table: zero extra infrastructure on free hosting. */
class DbStorage implements StorageDriver {
  async put(name: string, data: Buffer, contentType: string, ownerId?: string) {
    await prisma.uploadBlob.create({
      data: { name, data: new Uint8Array(data), contentType, size: data.length, createdById: ownerId ?? null },
    });
  }

  async get(name: string): Promise<StoredFile | null> {
    const row = await prisma.uploadBlob.findUnique({ where: { name } });
    if (!row) return null;
    return { data: Buffer.from(row.data), contentType: row.contentType, size: row.size };
  }

  async exists(name: string) {
    return (await prisma.uploadBlob.count({ where: { name } })) > 0;
  }

  async remove(name: string) {
    await prisma.uploadBlob.deleteMany({ where: { name } });
  }
}

/** Stores images on disk in UPLOAD_DIR (outside any web root; served only through the API). */
class FsStorage implements StorageDriver {
  constructor(private readonly dir: string) {}

  private file(name: string) {
    return path.join(this.dir, path.basename(name));
  }

  async put(name: string, data: Buffer, contentType: string) {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.file(name), data, { flag: 'wx' });
    await fs.writeFile(this.file(name) + '.json', JSON.stringify({ contentType, size: data.length }));
  }

  async get(name: string): Promise<StoredFile | null> {
    try {
      const [data, meta] = await Promise.all([
        fs.readFile(this.file(name)),
        fs.readFile(this.file(name) + '.json', 'utf8'),
      ]);
      const m = JSON.parse(meta) as { contentType: string; size: number };
      return { data, contentType: m.contentType, size: m.size };
    } catch {
      return null;
    }
  }

  async exists(name: string) {
    try {
      await fs.access(this.file(name));
      return true;
    } catch {
      return false;
    }
  }

  async remove(name: string) {
    await fs.rm(this.file(name), { force: true });
    await fs.rm(this.file(name) + '.json', { force: true });
  }
}

export const storage: StorageDriver = config.uploadDriver === 'fs' ? new FsStorage(config.uploadDir) : new DbStorage();

export const UPLOAD_PREFIX = '/uploads/files/';
export const UPLOAD_NAME_RE = /^[a-f0-9-]{36}\.(jpg|png|webp)$/;
