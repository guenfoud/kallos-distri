-- Indexes Prisma's schema language cannot express (SQLite flavour).
-- Applied after every `prisma db push` by scripts/sqlite-extra-indexes.ts
-- (npm run db:push) and by the test global setup.

-- StockLevel: one row per (product, batch) where "no batch" (NULL) counts as a value.
-- A plain UNIQUE(productId, batchId) would allow many (productId, NULL) rows.
CREATE UNIQUE INDEX IF NOT EXISTS "StockLevel_productId_batchId_nullsafe_key"
  ON "StockLevel" ("productId", IFNULL("batchId", ''));

-- Visit: at most ONE open visit per employee.
CREATE UNIQUE INDEX IF NOT EXISTS "Visit_one_open_per_employee"
  ON "Visit" ("employeeId") WHERE "status" = 'open';
