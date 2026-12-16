/**
 * Seed script.
 *   npm run db:seed        → company settings + one CEO account (idempotent)
 *   npm run db:seed:demo   → also demo users, catalogue, stock and markets
 *
 * Passwords: SEED_CEO_PASSWORD if set, otherwise a random temporary password that is
 * printed ONCE. Every seeded account must change its password at first login.
 */
import { prisma } from '../src/db';
import { config } from '../src/config';
import { nameKey, phoneKey } from '../src/lib/normalize';
import { generateTemporaryPassword, hashPassword } from '../src/lib/password';

async function ensureUser(username: string, displayName: string, role: string, phone: string | null, password?: string) {
  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) return { user: existing, password: null as string | null };
  const pw = password ?? generateTemporaryPassword();
  const user = await prisma.user.create({
    data: {
      username,
      displayName,
      role,
      phone: phoneKey(phone),
      passwordHash: await hashPassword(pw),
      mustChangePassword: true,
      preferences: { create: {} },
    },
  });
  return { user, password: pw };
}

async function main() {
  const demo = process.argv.includes('--demo');
  await prisma.companySettings.upsert({
    where: { id: 1 },
    create: { id: 1, name: 'Kallos Distri', timezone: config.defaultTimezone },
    update: {},
  });

  const created: { username: string; role: string; password: string }[] = [];
  const ceo = await ensureUser('ceo', 'CEO', 'ceo', null, process.env.SEED_CEO_PASSWORD || undefined);
  if (ceo.password) created.push({ username: 'ceo', role: 'ceo', password: ceo.password });

  if (demo) {
    const people: [string, string, string, string][] = [
      ['superviser1', 'Samir Superviseur', 'superviser', '0550000001'],
      ['stocker1', 'Karim Magasinier', 'stocker', '0550000002'],
      ['employee1', 'Amine Terrain', 'employee', '0550000003'],
      ['employee2', 'Yasmine Terrain', 'employee', '0550000004'],
    ];
    const ids: Record<string, string> = { ceo: ceo.user.id };
    for (const [username, name, role, phone] of people) {
      const r = await ensureUser(username, name, role, phone);
      ids[username] = r.user.id;
      if (r.password) created.push({ username, role, password: r.password });
    }

    if ((await prisma.product.count()) === 0) {
      const skin = await prisma.productCategory.create({ data: { name: 'Skin care' } });
      const hair = await prisma.productCategory.create({ data: { name: 'Hair care' } });
      const makeup = await prisma.productCategory.create({ data: { name: 'Make-up' } });
      const catalogue: [string, string, string, string, number, string][] = [
        ['Hydrating cream 50 ml', skin.id, 'Kallos', '50 ml', 85000, 'France'],
        ['Cleansing gel 200 ml', skin.id, 'Kallos', '200 ml', 62000, 'France'],
        ['Argan shampoo 400 ml', hair.id, 'Kallos', '400 ml', 74000, 'Morocco'],
        ['Keratin mask 250 ml', hair.id, 'Kallos', '250 ml', 98000, 'Italy'],
        ['Matte lipstick', makeup.id, 'Kallos', '4 g', 45000, 'Italy'],
        ['Mascara volume', makeup.id, 'Kallos', '10 ml', 56000, 'France'],
      ];
      for (const [name, categoryId, brand, sizeWeight, price, origin] of catalogue) {
        const p = await prisma.product.create({
          data: { name, categoryId, brand, sizeWeight, basePriceCentimes: price, countryOfOrigin: origin, lowStockThreshold: 20 },
        });
        await prisma.priceHistory.create({ data: { productId: p.id, newPriceCentimes: price, userId: ceo.user.id } });
        const batch = await prisma.productBatch.create({
          data: { productId: p.id, code: 'LOT-2026-01', qty: 200, expiryDate: new Date(Date.UTC(2027, 11, 31)) },
        });
        await prisma.stockLevel.create({ data: { productId: p.id, batchId: batch.id, qtyOnHand: 200 } });
        await prisma.stockMovement.create({
          data: { productId: p.id, batchId: batch.id, qty: 200, type: 'in_manual', reason: 'Initial stock', balanceAfter: 200, userId: ids.stocker1 ?? ceo.user.id },
        });
      }
    }

    if ((await prisma.market.count()) === 0) {
      const markets: [string, string, string, string, string, number, number][] = [
        ['Supérette El Amel', '0661000001', 'Mourad', 'Alger', 'Bab Ezzouar', 36.7213, 3.1834],
        ['Parfumerie Yasmine', '0661000002', 'Nadia', 'Alger', 'Hydra', 36.7409, 3.0359],
        ['Cosmétiques Nour', '0661000003', 'Rachid', 'Blida', 'Blida', 36.4701, 2.8277],
      ];
      for (const [name, phone, owner, wilaya, municipality, lat, lng] of markets) {
        await prisma.market.create({
          data: {
            name,
            nameKey: nameKey(name),
            phone,
            phoneKey: phoneKey(phone),
            ownerName: owner,
            wilaya,
            municipality,
            lat,
            lng,
            createdById: ids.employee1 ?? ceo.user.id,
            responsibleEmployeeId: ids.employee1 ?? null,
          },
        });
      }
    }
  }

  if (created.length) {
    console.log('\nAccounts created — temporary passwords are shown ONCE, store them safely:');
    for (const c of created) console.log(`  ${c.role.padEnd(10)} ${c.username.padEnd(12)} ${c.password}`);
    console.log('Each user must change the password at first login.\n');
  } else {
    console.log('Seed: nothing to create (accounts already exist).');
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
