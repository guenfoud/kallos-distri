import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { startOfLocalDay } from '../src/lib/time';
import { companyTimezone } from '../src/services/companyService';
import { autoCloseVisits } from '../src/services/visitService';
import { API, api, createMarket, createUser, type TestUser } from './helpers';

let emp: TestUser;
let emp2: TestUser;
let sup: TestUser;
let ceo: TestUser;
let stocker: TestUser;
let marketA: string;
let marketB: string;

beforeAll(async () => {
  [emp, emp2, sup, ceo, stocker] = await Promise.all([
    createUser('employee'),
    createUser('employee'),
    createUser('superviser'),
    createUser('ceo'),
    createUser('stocker'),
  ]);
  marketA = (await createMarket(emp.id)).id;
  marketB = (await createMarket(emp.id)).id;
});

const checkIn = (u: TestUser, body: Record<string, unknown>) => api().post(`${API}/visits/checkin`).set(u.auth).send(body);
const active = (u: TestUser) => api().get(`${API}/visits/active`).set(u.auth);

describe('check-in and check-out', () => {
  it('one open visit per employee; retries with the same clientUuid are idempotent', async () => {
    const clientUuid = crypto.randomUUID();
    const first = await checkIn(emp, { marketId: marketA, clientUuid, lat: 36.7538, lng: 3.0588 });
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    expect(first.body.visit).toMatchObject({ status: 'open', marketId: marketA, employeeId: emp.id, lat: 36.7538 });
    const id = first.body.visit.id;

    const retry = await checkIn(emp, { marketId: marketA, clientUuid });
    expect(retry.status).toBe(201);
    expect(retry.body.created).toBe(false);
    expect(retry.body.visit.id).toBe(id);

    const second = await checkIn(emp, { marketId: marketB });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('VISIT_ALREADY_OPEN');
    expect((await checkIn(emp2, { marketId: marketA, clientUuid })).status).toBe(403);

    expect((await active(emp)).body.visit.id).toBe(id);
    expect((await active(sup)).body.visits.map((v: { id: string }) => v.id)).toContain(id);

    const out = await api().post(`${API}/visits/${id}/checkout`).set(emp.auth).send({ result: 'no_order', notes: 'Owner away' });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ status: 'completed', result: 'no_order', notes: 'Owner away' });
    expect(out.body.checkOutAt).toEqual(expect.any(String));

    const twice = await api().post(`${API}/visits/${id}/checkout`).set(emp.auth).send({});
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('VISIT_NOT_OPEN');

    expect((await checkIn(emp, { marketId: marketB })).status).toBe(201);
  });

  it('cancel needs a reason and only the owner may cancel', async () => {
    const id = (await active(emp)).body.visit.id as string;
    expect((await api().post(`${API}/visits/${id}/cancel`).set(emp.auth).send({})).status).toBe(400);
    expect((await api().post(`${API}/visits/${id}/cancel`).set(emp2.auth).send({ reason: 'x' })).status).toBe(404);
    const ok = await api().post(`${API}/visits/${id}/cancel`).set(emp.auth).send({ reason: 'Wrong market' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'cancelled', cancelReason: 'Wrong market' });
    expect((await active(emp)).body.visit).toBeNull();
  });

  it('refuses archived or unknown markets, bad coordinates and non-employees', async () => {
    const archived = await createMarket(emp.id, { isActive: false });
    expect((await checkIn(emp, { marketId: archived.id })).status).toBe(404);
    expect((await checkIn(emp, { marketId: crypto.randomUUID() })).status).toBe(404);
    expect((await checkIn(emp, { marketId: marketA, lat: 120, lng: 3 })).status).toBe(400);
    for (const u of [ceo, sup, stocker]) {
      expect((await checkIn(u, { marketId: marketA })).status).toBe(403);
    }
  });
});

describe('visit history and corrections', () => {
  it('employees see only their own visits; managers see everyone and can filter', async () => {
    expect((await checkIn(emp2, { marketId: marketA })).status).toBe(201);
    const own = await api().get(`${API}/visits?employeeId=${emp.id}`).set(emp2.auth);
    expect(own.status).toBe(200);
    expect(own.body.items.length).toBeGreaterThan(0);
    expect(own.body.items.every((v: { employeeId: string }) => v.employeeId === emp2.id)).toBe(true);

    const filtered = await api().get(`${API}/visits?employeeId=${emp.id}`).set(sup.auth);
    expect(filtered.body.total).toBe(2); // one completed, one cancelled
    expect(filtered.body.items.every((v: { employeeId: string }) => v.employeeId === emp.id)).toBe(true);
    expect((await api().get(`${API}/visits?status=cancelled&employeeId=${emp.id}`).set(ceo.auth)).body.total).toBe(1);
    expect((await api().get(`${API}/visits`).set(stocker.auth)).status).toBe(403);

    const oneOfEmp = filtered.body.items[0].id as string;
    expect((await api().get(`${API}/visits/${oneOfEmp}`).set(sup.auth)).body.id).toBe(oneOfEmp);
    expect((await api().get(`${API}/visits/${oneOfEmp}`).set(emp.auth)).status).toBe(200);
    expect((await api().get(`${API}/visits/${oneOfEmp}`).set(emp2.auth)).status).toBe(404);
    expect((await api().get(`${API}/visits/${oneOfEmp}`).set(stocker.auth)).status).toBe(403);
  });

  it('supervisers correct visits; corrections are attributed and audited', async () => {
    const open = (await active(emp2)).body.visit;
    const checkInAt = new Date(open.checkInAt);
    const backwards = await api()
      .patch(`${API}/visits/${open.id}`)
      .set(sup.auth)
      .send({ checkOutAt: new Date(checkInAt.getTime() - 60_000).toISOString() });
    expect(backwards.status).toBe(400);
    expect(backwards.body.error.code).toBe('INVALID_VISIT_TIMES');
    expect((await api().patch(`${API}/visits/${open.id}`).set(emp2.auth).send({ notes: 'self edit' })).status).toBe(403);
    expect((await api().patch(`${API}/visits/${open.id}`).set(sup.auth).send({})).status).toBe(400);

    const checkOutAt = new Date(checkInAt.getTime() + 30 * 60_000).toISOString();
    const fixed = await api()
      .patch(`${API}/visits/${open.id}`)
      .set(sup.auth)
      .send({ checkOutAt, result: 'order_placed', notes: 'Closed by superviser' });
    expect(fixed.status).toBe(200);
    expect(fixed.body).toMatchObject({ status: 'completed', result: 'order_placed', notes: 'Closed by superviser' });
    expect(fixed.body.checkOutAt).toBe(checkOutAt);
    expect(fixed.body.editedBy.id).toBe(sup.id);
    expect(fixed.body.editedAt).toEqual(expect.any(String));

    const ev = await prisma.auditEvent.findFirst({ where: { entityType: 'visit', entityId: open.id, action: 'edit' } });
    expect(ev?.actorId).toBe(sup.id);
    expect(JSON.parse(ev!.before!).status).toBe('open');
    expect(JSON.parse(ev!.after!).status).toBe('completed');
  });
});

describe('automatic close at company midnight', () => {
  it('closes visits left open on a previous local day at the midnight that ended that day', async () => {
    const tz = await companyTimezone();
    const now = new Date();
    const todayStart = startOfLocalDay(now, tz);
    const [late, older, current] = await Promise.all([createUser('employee'), createUser('employee'), createUser('employee')]);
    const yesterdayEvening = await prisma.visit.create({
      data: { employeeId: late.id, marketId: marketA, status: 'open', checkInAt: new Date(todayStart.getTime() - 6 * 3600_000) },
    });
    const twoDaysAgo = await prisma.visit.create({
      data: { employeeId: older.id, marketId: marketA, status: 'open', checkInAt: new Date(todayStart.getTime() - 30 * 3600_000) },
    });
    const today = await prisma.visit.create({
      data: { employeeId: current.id, marketId: marketA, status: 'open', checkInAt: now },
    });

    expect(await autoCloseVisits(now)).toBe(2);
    const a = await prisma.visit.findUniqueOrThrow({ where: { id: yesterdayEvening.id } });
    expect(a.status).toBe('auto_closed');
    expect(a.checkOutAt?.toISOString()).toBe(todayStart.toISOString());
    const b = await prisma.visit.findUniqueOrThrow({ where: { id: twoDaysAgo.id } });
    expect(b.status).toBe('auto_closed');
    // Africa/Algiers has no DST, so the previous local midnight is exactly 24 h earlier.
    expect(b.checkOutAt?.toISOString()).toBe(new Date(todayStart.getTime() - 24 * 3600_000).toISOString());
    expect((await prisma.visit.findUniqueOrThrow({ where: { id: today.id } })).status).toBe('open');

    expect(await autoCloseVisits(now)).toBe(0);
    const ev = await prisma.auditEvent.findFirst({ where: { entityType: 'visit', entityId: a.id, action: 'auto_close' } });
    expect(ev).not.toBeNull();
    expect((await checkIn(late, { marketId: marketA })).status).toBe(201);
  });

  it('the database itself refuses a second open visit for one employee', async () => {
    const u = await createUser('employee');
    await prisma.visit.create({ data: { employeeId: u.id, marketId: marketA, status: 'open', checkInAt: new Date() } });
    await expect(
      prisma.visit.create({ data: { employeeId: u.id, marketId: marketB, status: 'open', checkInAt: new Date() } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    // Closed visits are not limited.
    await prisma.visit.create({ data: { employeeId: u.id, marketId: marketB, status: 'completed', checkInAt: new Date() } });
  });
});
