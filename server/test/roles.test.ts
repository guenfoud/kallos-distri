/** Full role matrix: 4 roles × sensitive endpoints. UI hiding is cosmetic; the API decides. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Role } from '../src/lib/permissions';
import { API, api, closeServer, createMarket, createOrder, createProduct, createUser, uniq, type TestUser } from './helpers';

const ROLES: Role[] = ['ceo', 'superviser', 'stocker', 'employee'];
let u: Record<Role, TestUser>;
let marketId: string;
let productId: string;

beforeAll(async () => {
  u = {
    ceo: await createUser('ceo'),
    superviser: await createUser('superviser'),
    stocker: await createUser('stocker'),
    employee: await createUser('employee'),
  };
  marketId = (await createMarket(u.employee.id)).id;
  productId = (await createProduct({ price: 5_000, stock: 50 })).id;
});

afterAll(closeServer);

type Expect = Record<Role, number>;
const only = (allowed: Partial<Record<Role, number>>, denied = 403): Expect =>
  Object.fromEntries(ROLES.map((r) => [r, allowed[r] ?? denied])) as Expect;

const CASES: { name: string; method: 'get' | 'post' | 'patch'; path: () => string; body?: () => unknown; expect: Expect }[] = [
  { name: 'GET /users', method: 'get', path: () => '/users', expect: only({ ceo: 200, superviser: 200 }) },
  { name: 'GET /inventory', method: 'get', path: () => '/inventory', expect: only({ ceo: 200, stocker: 200 }) },
  { name: 'GET /inventory/levels', method: 'get', path: () => '/inventory/levels', expect: only({ ceo: 200, stocker: 200 }) },
  { name: 'GET /inventory/movements', method: 'get', path: () => '/inventory/movements', expect: only({ ceo: 200, stocker: 200 }) },
  { name: 'GET /inventory/expiring', method: 'get', path: () => '/inventory/expiring?days=30', expect: only({ ceo: 200, stocker: 200 }) },
  {
    name: 'POST /inventory/movements',
    method: 'post',
    path: () => '/inventory/movements',
    body: () => ({ productId, qty: 1, type: 'in_manual' }),
    expect: only({ ceo: 201, stocker: 201 }),
  },
  { name: 'GET /reports/financial', method: 'get', path: () => '/reports/financial?type=sales', expect: only({ ceo: 200 }) },
  {
    name: 'GET /reports/financial/export',
    method: 'get',
    path: () => '/reports/financial/export?type=sales&format=csv',
    expect: only({ ceo: 200 }),
  },
  { name: 'GET /reports/dashboard', method: 'get', path: () => '/reports/dashboard', expect: only({ ceo: 200, superviser: 200, stocker: 200, employee: 200 }) },
  { name: 'GET /debts', method: 'get', path: () => '/debts', expect: only({ ceo: 200, employee: 200 }) },
  { name: 'GET /payments', method: 'get', path: () => '/payments', expect: only({ ceo: 200, employee: 200 }) },
  { name: 'GET /locations', method: 'get', path: () => '/locations', expect: only({ ceo: 200, superviser: 200 }) },
  { name: 'POST /locations/start', method: 'post', path: () => '/locations/start', body: () => ({}), expect: only({ employee: 200 }) },
  { name: 'GET /activity', method: 'get', path: () => '/activity', expect: only({ ceo: 200, superviser: 200 }) },
  { name: 'GET /visits', method: 'get', path: () => '/visits', expect: only({ ceo: 200, superviser: 200, employee: 200 }) },
  {
    name: 'PATCH /settings/company',
    method: 'patch',
    path: () => '/settings/company',
    body: () => ({ name: 'Kallos Distri' }),
    expect: only({ ceo: 200 }),
  },
  {
    name: 'POST /products',
    method: 'post',
    path: () => '/products',
    body: () => ({ name: uniq('p'), basePriceCentimes: 1_000 }),
    expect: only({ ceo: 201, stocker: 201 }),
  },
  {
    name: 'POST /categories',
    method: 'post',
    path: () => '/categories',
    body: () => ({ name: uniq('cat') }),
    expect: only({ ceo: 201, stocker: 201 }),
  },
  {
    name: 'POST /markets',
    method: 'post',
    path: () => '/markets',
    body: () => ({ name: uniq('m') }),
    expect: only({ ceo: 201, superviser: 201, employee: 201 }),
  },
  {
    name: 'POST /orders',
    method: 'post',
    path: () => '/orders',
    body: () => ({ marketId, paymentMethod: 'credit', items: [{ productId, qty: 1 }] }),
    expect: only({ ceo: 201, employee: 201 }),
  },
  {
    name: 'POST /visits/checkin',
    method: 'post',
    path: () => '/visits/checkin',
    body: () => ({ marketId }),
    expect: only({ employee: 201 }),
  },
  {
    name: 'POST /users (employee role)',
    method: 'post',
    path: () => '/users',
    body: () => ({ username: uniq('new'), displayName: 'New Employee', role: 'employee' }),
    expect: only({ ceo: 201, superviser: 201 }),
  },
  {
    name: 'POST /users (stocker role)',
    method: 'post',
    path: () => '/users',
    body: () => ({ username: uniq('new'), displayName: 'New Stocker', role: 'stocker' }),
    expect: only({ ceo: 201 }),
  },
];

describe('role matrix', () => {
  for (const c of CASES) {
    for (const role of ROLES) {
      it(`${c.name} as ${role} → ${c.expect[role]}`, async () => {
        const req = api()[c.method](`${API}${c.path()}`).set(u[role].auth);
        const res = c.body ? await req.send(c.body() as object) : await req;
        expect(res.status, JSON.stringify(res.body)).toBe(c.expect[role]);
        if (res.status === 403) expect(res.body.error.code).toMatch(/FORBIDDEN/);
      });
    }
  }
});

describe('order processing is stocker-only', () => {
  it.each(['ceo', 'superviser', 'employee'] as Role[])('%s cannot approve', async (role) => {
    const id = (await createOrder(u.employee, marketId, [{ productId, qty: 1 }])).body.order.id;
    const r = await api().post(`${API}/orders/${id}/approve`).set(u[role].auth).send({});
    expect(r.status).toBe(403);
  });
  it('stocker approves', async () => {
    const id = (await createOrder(u.employee, marketId, [{ productId, qty: 1 }])).body.order.id;
    expect((await api().post(`${API}/orders/${id}/approve`).set(u.stocker.auth).send({})).status).toBe(200);
  });
});

describe('stock quantities are never sent to employees or supervisers', () => {
  it.each(ROLES)('GET /products as %s', async (role) => {
    const list = await api().get(`${API}/products`).set(u[role].auth);
    expect(list.status).toBe(200);
    const item = list.body.items.find((p: { id: string }) => p.id === productId);
    expect(item).toBeDefined();
    const one = await api().get(`${API}/products/${productId}`).set(u[role].auth);
    const sees = role === 'ceo' || role === 'stocker';
    for (const body of [item, one.body]) {
      expect('stock' in body).toBe(sees);
      expect('lowStockThreshold' in body).toBe(sees);
      expect(JSON.stringify(body)).not.toMatch(sees ? /$^/ : /qtyOnHand/);
    }
  });
});
