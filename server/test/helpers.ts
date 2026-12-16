import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { User } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/db';
import { nameKey, phoneKey } from '../src/lib/normalize';
import { hashPassword } from '../src/lib/password';
import type { Role } from '../src/lib/permissions';
import { issueTokens } from '../src/services/authService';
import { currentVersions } from '../src/services/legalService';

export const API = '/api/v1';

let server: http.Server | null = null;

/**
 * One real HTTP server per test file (started by test/setup.ts), so concurrent
 * requests are truly concurrent. It listens on loopback only, and is fully bound
 * before the first request: supertest would otherwise start (and later close)
 * a second listener of its own.
 */
export async function startServer(): Promise<void> {
  if (server) return;
  server = await listenLocal(createApp());
}

/** Starts a loopback-only HTTP server and resolves once it is bound. */
export async function listenLocal(handler: http.RequestListener): Promise<http.Server> {
  const s = http.createServer(handler);
  await new Promise<void>((resolve, reject) => {
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => resolve());
  });
  return s;
}

export function closeLocal(s: http.Server): Promise<void> {
  return new Promise((resolve) => s.close(() => resolve()));
}

/** supertest/superagent parser that keeps any response body as a Buffer (PDF, XLSX, CSV, images). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function binaryParser(res: any, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

export function api() {
  if (!server) throw new Error('Test server is not running: test/setup.ts must be in vitest setupFiles');
  return request(server);
}

export async function closeServer() {
  if (server) {
    const s = server;
    server = null;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
}

export function serverPort(): number {
  return (server?.address() as AddressInfo).port;
}

let counter = 0;
export function uniq(prefix = 'x'): string {
  counter++;
  return `${prefix}${counter.toString(36)}${crypto.randomBytes(3).toString('hex')}`.toLowerCase().slice(0, 30);
}

export interface TestUser extends User {
  password: string;
  token: string;
  refreshToken: string;
  auth: { Authorization: string };
}

export async function createUser(
  role: Role,
  opts: { mustChangePassword?: boolean; acceptLegal?: boolean; password?: string; phone?: string; isActive?: boolean } = {},
): Promise<TestUser> {
  const password = opts.password ?? 'Passw0rd-test';
  const username = uniq(role.slice(0, 3));
  const user = await prisma.user.create({
    data: {
      username,
      displayName: `Test ${role} ${username}`, // unique across test files (they share one database)
      role,
      phone: phoneKey(opts.phone ?? null),
      passwordHash: await hashPassword(password),
      mustChangePassword: opts.mustChangePassword ?? false,
      isActive: opts.isActive ?? true,
      preferences: { create: {} },
    },
  });
  if (opts.acceptLegal ?? true) {
    const v = currentVersions();
    await prisma.legalAcceptance.createMany({
      data: [
        { userId: user.id, document: 'terms', version: v.terms },
        { userId: user.id, document: 'privacy', version: v.privacy },
      ],
    });
  }
  const tokens = await issueTokens(user);
  return {
    ...user,
    password,
    token: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    auth: { Authorization: `Bearer ${tokens.accessToken}` },
  };
}

export async function createProduct(opts: { price?: number; stock?: number; name?: string; isActive?: boolean } = {}) {
  const product = await prisma.product.create({
    data: { name: opts.name ?? uniq('prod'), basePriceCentimes: opts.price ?? 10_000, isActive: opts.isActive ?? true },
  });
  if (opts.stock !== undefined) {
    await prisma.stockLevel.create({ data: { productId: product.id, batchId: null, qtyOnHand: opts.stock } });
  }
  return product;
}

export async function createMarket(
  createdById: string,
  opts: { name?: string; phone?: string; responsibleEmployeeId?: string | null; lat?: number; lng?: number; isActive?: boolean } = {},
) {
  const name = opts.name ?? uniq('market');
  return prisma.market.create({
    data: {
      name,
      nameKey: nameKey(name),
      phone: opts.phone ?? null,
      phoneKey: phoneKey(opts.phone ?? null),
      createdById,
      responsibleEmployeeId: opts.responsibleEmployeeId ?? null,
      lat: opts.lat ?? null,
      lng: opts.lng ?? null,
      isActive: opts.isActive ?? true,
    },
  });
}

/** Minimal valid images (only the magic bytes matter to the server). */
export const PNG_1PX = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6300010000000500010d0a2db40000000049454e44ae426082',
  'hex',
);
export const JPEG_HEADER = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
export const WEBP_HEADER = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(32, 1)]);

export async function uploadPng(user: TestUser): Promise<string> {
  const res = await api().post(`${API}/uploads/image`).set(user.auth).attach('file', PNG_1PX, 'proof.png');
  if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.path as string;
}

export async function createOrder(
  user: TestUser,
  marketId: string,
  items: { productId: string; qty: number; unitPriceCentimes?: number }[],
  extra: Record<string, unknown> = {},
) {
  return api()
    .post(`${API}/orders`)
    .set(user.auth)
    .send({ marketId, paymentMethod: 'cash_on_delivery', items, ...extra });
}

/** Creates an order and drives it to `target` status through the real API. */
export async function orderInStatus(
  employee: TestUser,
  stocker: TestUser,
  marketId: string,
  items: { productId: string; qty: number }[],
  target: 'submitted' | 'approved' | 'prepared' | 'delivered',
) {
  const created = await createOrder(employee, marketId, items);
  if (created.status !== 201) throw new Error(`order create failed: ${JSON.stringify(created.body)}`);
  const id = created.body.order.id as string;
  const steps: ['approve' | 'prepare' | 'deliver', string][] = [
    ['approve', 'approved'],
    ['prepare', 'prepared'],
    ['deliver', 'delivered'],
  ];
  for (const [action, status] of steps) {
    if (['submitted'].includes(target)) break;
    const body = action === 'deliver' ? { deliveryPhotoPath: await uploadPng(stocker) } : {};
    const r = await api().post(`${API}/orders/${id}/${action}`).set(stocker.auth).send(body);
    if (r.status !== 200) throw new Error(`${action} failed: ${JSON.stringify(r.body)}`);
    if (status === target) break;
  }
  const order = await prisma.order.findUniqueOrThrow({ where: { id }, include: { invoice: true } });
  return order;
}
