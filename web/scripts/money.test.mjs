/**
 * Web money math against the shared vectors (npm test). Uses node:test and the
 * project's own TypeScript compiler to load src/lib/money.ts — no extra deps.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(webRoot, 'src', 'lib', 'money.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const money = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
const vectors = JSON.parse(readFileSync(join(webRoot, '..', 'shared', 'money-vectors.json'), 'utf8'));

test('discount vectors (half-up basis points)', () => {
  for (const v of vectors.discount) {
    assert.equal(money.discountCentimes(v.subtotal, v.type, v.value), v.expected, JSON.stringify(v));
  }
});

test('discount errors', () => {
  for (const v of vectors.discountErrors) {
    assert.throws(() => money.discountCentimes(v.subtotal, v.type, v.value), (e) => e.code === v.code, JSON.stringify(v));
  }
});

test('order totals', () => {
  for (const v of vectors.orders) {
    assert.deepEqual(money.orderTotals(v.lines, v.type, v.value), {
      subtotalCentimes: v.subtotal,
      discountCentimes: v.discount,
      totalCentimes: v.total,
    });
  }
});

test('DZD formatting', () => {
  for (const v of vectors.format) assert.equal(money.formatDZD(v.centimes), v.text);
});

test('parseDA reads typed amounts without floating point', () => {
  const cases = [
    ['1250', 125000],
    ['1250.5', 125050],
    ['1250,50', 125050],
    ['1 250,50', 125050],
    ['1,250.50', 125050],
    ['1,250', 125000],
    ['0.01', 1],
    ['0,1', 10],
    ['  42 DA', 4200],
    ['999999999999.99', 99999999999999],
  ];
  for (const [input, expected] of cases) assert.equal(money.parseDA(input), expected, input);
  for (const bad of ['', 'abc', '-5', '1.234', '1,2,3', '12..5', '1e3', '1000000000000']) {
    assert.equal(money.parseDA(bad), null, bad);
  }
});

test('centimesToInput round-trips through parseDA', () => {
  for (const c of [0, 1, 99, 100, 125050, 99999999999999]) assert.equal(money.parseDA(money.centimesToInput(c)), c);
});

test('percent basis points', () => {
  assert.equal(money.parsePercentBp('12.5'), 1250);
  assert.equal(money.parsePercentBp('12,50 %'), 1250);
  assert.equal(money.parsePercentBp('100'), 10000);
  assert.equal(money.parsePercentBp('100.01'), null);
  assert.equal(money.parsePercentBp('-1'), null);
  assert.equal(money.formatPercentBp(1250), '12.50 %');
});
