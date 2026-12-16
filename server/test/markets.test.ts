import crypto from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { API, api, createMarket, createUser, uniq, uploadPng, type TestUser } from './helpers';

let ceo: TestUser;
let sup: TestUser;
let stocker: TestUser;
let empA: TestUser;
let empB: TestUser;

beforeAll(async () => {
  [ceo, sup, stocker, empA, empB] = await Promise.all([
    createUser('ceo'),
    createUser('superviser'),
    createUser('stocker'),
    createUser('employee'),
    createUser('employee'),
  ]);
});

const randomPhone = () => `06${crypto.randomInt(10_000_000, 99_999_999)}`;
/** Somewhere no other test puts a market. */
const randomSpot = () => ({ lat: 20 + Math.random() * 10, lng: -5 + Math.random() * 10 });
const create = (u: TestUser, body: Record<string, unknown>) => api().post(`${API}/markets`).set(u.auth).send(body);
const ids = (items: { id: string }[]) => items.map((x) => x.id);

describe('creating markets', () => {
  it('a phone number already used (after normalisation) needs explicit confirmation', async () => {
    const phone = randomPhone();
    const a = await create(empA, { name: uniq('Superette'), phone });
    expect(a.status).toBe(201);
    expect(a.body.created).toBe(true);
    expect(a.body.market.createdById).toBe(empA.id);
    expect(a.body.market.nameKey).toBeUndefined();
    expect(a.body.market.phoneKey).toBeUndefined();

    const international = `+213 ${phone.slice(1, 4)} ${phone.slice(4)}`;
    const dup = await create(empB, { name: uniq('Other'), phone: international });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_WARNING');
    expect(dup.body.error.details.duplicates).toEqual([expect.objectContaining({ id: a.body.market.id, reasons: ['phone'] })]);

    const forced = await create(empB, { name: uniq('Other'), phone: international, confirmDuplicate: true });
    expect(forced.status).toBe(201);
  });

  it('the same name (any case or spacing) or a spot within 50 m is a likely duplicate', async () => {
    const spot = randomSpot();
    const name = uniq('Epicerie');
    const a = await create(empA, { name, ...spot });
    expect(a.status).toBe(201);

    const byName = await create(empA, { name: `  ${name.toUpperCase()}  ` });
    expect(byName.status).toBe(409);
    expect(byName.body.error.details.duplicates[0].reasons).toEqual(['name']);

    const near = await create(empA, { name: uniq('Near'), lat: spot.lat + 0.0002, lng: spot.lng });
    expect(near.status).toBe(409);
    const candidate = near.body.error.details.duplicates[0];
    expect(candidate.reasons).toEqual(['geo']);
    expect(candidate.distanceM).toBeGreaterThan(15);
    expect(candidate.distanceM).toBeLessThan(30);

    expect((await create(empA, { name: uniq('Far'), lat: spot.lat + 0.001, lng: spot.lng })).status).toBe(201);

    const check = await api().get(`${API}/markets/duplicates/check`).query({ name, lat: spot.lat, lng: spot.lng }).set(empB.auth);
    expect(check.status).toBe(200);
    const found = check.body.duplicates.find((d: { id: string }) => d.id === a.body.market.id);
    expect(found.reasons).toEqual(['name', 'geo']);
  });

  it('offline retries with the same clientUuid return the same market', async () => {
    const clientUuid = crypto.randomUUID();
    const body = { name: uniq('Kiosk'), clientUuid };
    const a = await create(empA, body);
    const b = await create(empA, body);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(b.body.created).toBe(false);
    expect(b.body.market.id).toBe(a.body.market.id);
    expect((await create(empB, body)).status).toBe(403);
    expect(await prisma.market.count({ where: { clientUuid } })).toBe(1);
  });

  it('employees cannot assign markets to someone else; stockers cannot create markets', async () => {
    expect((await create(empA, { name: uniq('m'), responsibleEmployeeId: empB.id })).status).toBe(403);
    const own = await create(empA, { name: uniq('m'), responsibleEmployeeId: empA.id });
    expect(own.status).toBe(201);
    expect(own.body.market.responsibleEmployeeId).toBe(empA.id);
    expect((await create(stocker, { name: uniq('m') })).status).toBe(403);
    expect((await create(empA, { name: uniq('m'), lat: 36.7 })).status).toBe(400); // lat without lng
  });
});

describe('archiving', () => {
  it('archived markets disappear for employees and stockers, stay visible to managers', async () => {
    const m = await createMarket(empA.id);
    expect((await api().post(`${API}/markets/${m.id}/archive`).set(empA.auth)).status).toBe(403);
    const archived = await api().post(`${API}/markets/${m.id}/archive`).set(sup.auth);
    expect(archived.status).toBe(200);
    expect(archived.body.isActive).toBe(false);
    expect(archived.body.archivedBy.id).toBe(sup.id);
    expect((await api().post(`${API}/markets/${m.id}/archive`).set(sup.auth)).status).toBe(409);

    for (const u of [empA, stocker]) {
      expect((await api().get(`${API}/markets/${m.id}`).set(u.auth)).status).toBe(404);
      const list = await api().get(`${API}/markets?includeArchived=true&pageSize=500`).set(u.auth);
      expect(ids(list.body.items)).not.toContain(m.id);
    }
    const managers = await api().get(`${API}/markets?archivedOnly=true&pageSize=500`).set(ceo.auth);
    expect(ids(managers.body.items)).toContain(m.id);
    expect((await api().get(`${API}/markets/${m.id}`).set(sup.auth)).status).toBe(200);

    const back = await api().post(`${API}/markets/${m.id}/reactivate`).set(ceo.auth);
    expect(back.status).toBe(200);
    expect(back.body.isActive).toBe(true);
    expect((await api().get(`${API}/markets/${m.id}`).set(empA.auth)).status).toBe(200);
  });
});

describe('editing and assignment', () => {
  it('employees edit only markets they created or are responsible for', async () => {
    const m = await createMarket(empA.id);
    expect((await api().patch(`${API}/markets/${m.id}`).set(empB.auth).send({ ownerName: 'B' })).status).toBe(403);
    expect((await api().patch(`${API}/markets/${m.id}`).set(stocker.auth).send({ ownerName: 'S' })).status).toBe(403);

    const byCreator = await api().patch(`${API}/markets/${m.id}`).set(empA.auth).send({ ownerName: 'Mr A' });
    expect(byCreator.status).toBe(200);
    expect(byCreator.body.ownerName).toBe('Mr A');

    const assigned = await api().post(`${API}/markets/${m.id}/assign`).set(sup.auth).send({ responsibleEmployeeId: empB.id });
    expect(assigned.status).toBe(200);
    expect(assigned.body.responsibleEmployeeId).toBe(empB.id);
    expect((await api().patch(`${API}/markets/${m.id}`).set(empB.auth).send({ address: 'Rue 1' })).status).toBe(200);

    const events = await prisma.auditEvent.findMany({ where: { entityType: 'market', entityId: m.id } });
    expect(events.map((e) => e.action).sort()).toEqual(['assign', 'update', 'update']);
  });

  it('markets are assigned only to active employees, by managers', async () => {
    const m = await createMarket(empA.id);
    const bad = await api().post(`${API}/markets/${m.id}/assign`).set(ceo.auth).send({ responsibleEmployeeId: stocker.id });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_EMPLOYEE');
    expect((await api().post(`${API}/markets/${m.id}/assign`).set(empA.auth).send({ responsibleEmployeeId: empA.id })).status).toBe(403);
    const cleared = await api().post(`${API}/markets/${m.id}/assign`).set(ceo.auth).send({ responsibleEmployeeId: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.responsibleEmployeeId).toBeNull();
  });

  it('changing the phone to one already in use also needs confirmation', async () => {
    const phone = randomPhone();
    await createMarket(empA.id, { phone });
    const m = await createMarket(empA.id);
    const r = await api().patch(`${API}/markets/${m.id}`).set(empA.auth).send({ phone });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('DUPLICATE_WARNING');
    expect((await api().patch(`${API}/markets/${m.id}`).set(empA.auth).send({ phone, confirmDuplicate: true })).status).toBe(200);
  });
});

describe('market notes', () => {
  it('any note writer may edit any note (attributed); only the author or a manager deletes (soft)', async () => {
    const m = await createMarket(empA.id);
    const created = await api().post(`${API}/markets/${m.id}/notes`).set(empA.auth).send({ content: 'Prefers deliveries on Sunday' });
    expect(created.status).toBe(201);
    const noteId = created.body.note.id;
    expect(created.body.note.author.id).toBe(empA.id);

    const edited = await api().patch(`${API}/market-notes/${noteId}`).set(empB.auth).send({ content: 'Prefers Sunday mornings' });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ content: 'Prefers Sunday mornings' });
    expect(edited.body.author.id).toBe(empA.id);
    expect(edited.body.editedBy.id).toBe(empB.id);

    expect((await api().delete(`${API}/market-notes/${noteId}`).set(empB.auth)).status).toBe(403);
    expect((await api().post(`${API}/markets/${m.id}/notes`).set(stocker.auth).send({ content: 'x' })).status).toBe(403);
    expect((await api().get(`${API}/markets/${m.id}/notes`).set(stocker.auth)).status).toBe(200);

    expect((await api().delete(`${API}/market-notes/${noteId}`).set(sup.auth)).status).toBe(204);
    const list = await api().get(`${API}/markets/${m.id}/notes`).set(empA.auth);
    expect(ids(list.body.items)).not.toContain(noteId);
    expect((await prisma.marketNote.findUniqueOrThrow({ where: { id: noteId } })).deletedAt).not.toBeNull();
    expect((await api().patch(`${API}/market-notes/${noteId}`).set(empA.auth).send({ content: 'again' })).status).toBe(404);
  });

  it('authors delete their own notes; photos must be real uploads; archived markets take no notes', async () => {
    const m = await createMarket(empA.id);
    const fake = await api()
      .post(`${API}/markets/${m.id}/notes`)
      .set(empA.auth)
      .send({ content: 'photo', photoPath: `/uploads/files/${crypto.randomUUID()}.jpg` });
    expect(fake.status).toBe(400);
    expect(fake.body.error.code).toBe('UPLOAD_NOT_FOUND');

    const photoPath = await uploadPng(empA);
    const withPhoto = await api().post(`${API}/markets/${m.id}/notes`).set(empA.auth).send({ content: 'Shelf photo', photoPath });
    expect(withPhoto.status).toBe(201);
    expect(withPhoto.body.note.photoPath).toBe(photoPath);
    expect((await api().delete(`${API}/market-notes/${withPhoto.body.note.id}`).set(empA.auth)).status).toBe(204);

    const archived = await createMarket(empA.id, { isActive: false });
    const late = await api().post(`${API}/markets/${archived.id}/notes`).set(sup.auth).send({ content: 'Late note' });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('MARKET_ARCHIVED');
    expect((await api().post(`${API}/markets/${archived.id}/notes`).set(empA.auth).send({ content: 'Late' })).status).toBe(404);
  });
});
