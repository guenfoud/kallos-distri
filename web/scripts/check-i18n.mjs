#!/usr/bin/env node
/**
 * Verifies the web translations (npm run check:i18n):
 *  1. en / fr / ar have exactly the same keys, no empty values, and the same
 *     {{placeholders}} per key;
 *  2. every literal key passed to t('…') in src/ exists;
 *  3. every dynamic key t(`prefix.${x}`) has a known prefix whose members all
 *     exist (members are read from types.ts / permissions.ts / the server);
 *  4. every error code the API can return (server/src) has errors.<CODE>.
 * Exits 1 on any problem.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(webRoot, 'src');
const serverSrc = join(webRoot, '..', 'server', 'src');
const LOCALES = ['en', 'fr', 'ar'];
const problems = [];

function walk(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

const placeholders = (s) => [...String(s).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort().join(',');

// ── 1. locale parity ────────────────────────────────────────────────────────
const dict = {};
for (const l of LOCALES) dict[l] = flatten(JSON.parse(readFileSync(join(src, 'locales', `${l}.json`), 'utf8')));
const enKeys = Object.keys(dict.en);
for (const l of LOCALES) {
  for (const k of enKeys) if (!(k in dict[l])) problems.push(`${l}.json: missing "${k}"`);
  for (const [k, v] of Object.entries(dict[l])) {
    if (!(k in dict.en)) problems.push(`${l}.json: key "${k}" is not in en.json`);
    if (typeof v !== 'string' || !v.trim()) problems.push(`${l}.json: "${k}" is empty or not a string`);
    else if (k in dict.en && placeholders(v) !== placeholders(dict.en[k]))
      problems.push(`${l}.json: "${k}" placeholders {${placeholders(v)}} differ from en {${placeholders(dict.en[k])}}`);
  }
}
const has = (key) => key in dict.en;

// ── members of dynamic namespaces ───────────────────────────────────────────
const typesTs = readFileSync(join(src, 'types.ts'), 'utf8');
function constArray(name) {
  const m = typesTs.match(new RegExp(`export const ${name}\\s*(?::[^=]+)?=\\s*\\[([^\\]]*)\\]`));
  if (!m) throw new Error(`types.ts: ${name} not found`);
  return [...m[1].matchAll(/'([\w-]+)'/g)].map((x) => x[1]);
}
const permissionsTs = readFileSync(join(src, 'permissions.ts'), 'utf8');
const sectionKeys = [...permissionsTs.matchAll(/\{\s*key:\s*'(\w+)'/g)].map((m) => m[1]);
const reportColumns = existsSync(join(serverSrc, 'services', 'reportService.ts'))
  ? [...new Set([...readFileSync(join(serverSrc, 'services', 'reportService.ts'), 'utf8').matchAll(/key: '(\w+)'/g)].map((m) => m[1]))]
  : [];
const miscTsx = readFileSync(join(src, 'pages', 'Misc.tsx'), 'utf8');
const entityTypes = [...(miscTsx.match(/const ENTITY_TYPES = \[([^\]]*)\]/)?.[1] ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1]);

// Server error codes: every UPPER_CASE string literal in server/src except these.
const NOT_CODES = new Set([
  'ABCDEFGHJKLMNPQRSTUVWXYZ', 'DELETE', 'DENY', 'HS256', 'LIMIT_FILE_COUNT', 'LIMIT_FILE_SIZE', 'LIMIT_UNEXPECTED_FILE',
  'NFKC', 'OPTIONS', 'P2002', 'P2003', 'P2025', 'P2034', 'PATCH', 'POST', 'PRIMARY', 'RIFF', 'SIGINT', 'SIGTERM', 'WEBP',
]);
const serverCodes = new Set();
if (existsSync(serverSrc)) {
  for (const f of walk(serverSrc, ['.ts'])) {
    for (const m of readFileSync(f, 'utf8').matchAll(/'([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)'/g)) {
      if (m[1].length >= 4 && !NOT_CODES.has(m[1])) serverCodes.add(m[1]);
    }
  }
} else {
  problems.push('server/src not found: cannot check error codes');
}
const moneyTs = readFileSync(join(src, 'lib', 'money.ts'), 'utf8');
const clientCodes = [...moneyTs.matchAll(/new MoneyError\('(\w+)'\)/g)].map((m) => m[1]);
const errorCodes = [...new Set([...serverCodes, ...clientCodes, 'NETWORK_ERROR'])];

const DYNAMIC = {
  'nav.': sectionKeys,
  'navShort.': ['dashboard', 'markets', 'visits', 'orders', 'more'],
  'roles.': ['ceo', 'superviser', 'stocker', 'employee'],
  'orderStatus.': constArray('ORDER_STATUSES'),
  'visitStatus.': constArray('VISIT_STATUSES'),
  'visitResult.': constArray('VISIT_RESULTS'),
  'movementType.': constArray('MOVEMENT_TYPES'),
  'orderPayment.': constArray('ORDER_PAYMENT_METHODS'),
  'paymentMethod.': constArray('PAYMENT_METHODS'),
  'discountType.': constArray('DISCOUNT_TYPES'),
  'priceSource.': ['explicit', 'market', 'base'],
  'languages.': ['fr', 'ar', 'en'],
  'markets.dupReason.': ['name', 'phone', 'geo'],
  'activity.entities.': entityTypes,
  'payments.auditAction.': ['create', 'correct'],
  'reports.types.': constArray('REPORT_TYPES'),
  'reports.periods.': constArray('PERIODS'),
  'reports.columns.': reportColumns,
  'errors.': errorCodes,
  'settings.themes.': ['system', 'light', 'dark'],
};
if (sectionKeys.length < 10) problems.push(`permissions.ts: expected the SECTIONS keys, found ${sectionKeys.length}`);
if (reportColumns.length === 0) problems.push('reportService.ts: no report column keys found');
if (entityTypes.length === 0) problems.push('Misc.tsx: ENTITY_TYPES not found');
for (const [prefix, members] of Object.entries(DYNAMIC)) {
  for (const m of members) if (!has(prefix + m)) problems.push(`missing "${prefix}${m}" (dynamic key)`);
}

// ── 2/3. keys used in code ──────────────────────────────────────────────────
// t('key'), i18n.t('key'), t(`prefix.${x}`); plus literal keys handed to t() indirectly
// through variables are listed in INDIRECT below.
const INDIRECT = ['password.mismatch', 'errors.WEAK_PASSWORD'];
for (const k of INDIRECT) if (!has(k)) problems.push(`missing "${k}" (used indirectly)`);
const literalRe = /(?<![\w$])(?:i18n\.)?t\(\s*(['"])([^'"\n]+)\1/g;
const templateRe = /(?<![\w$])(?:i18n\.)?t\(\s*`([^`]*)`/g;
let used = 0;
for (const f of walk(src, ['.ts', '.tsx'])) {
  const text = readFileSync(f, 'utf8');
  const rel = relative(webRoot, f);
  for (const m of text.matchAll(literalRe)) {
    used++;
    if (!has(m[2])) problems.push(`${rel}: t('${m[2]}') has no translation`);
  }
  for (const m of text.matchAll(templateRe)) {
    used++;
    const tpl = m[1];
    const i = tpl.indexOf('${');
    if (i === -1) {
      if (!has(tpl)) problems.push(`${rel}: t(\`${tpl}\`) has no translation`);
      continue;
    }
    const prefix = tpl.slice(0, i);
    if (!(prefix in DYNAMIC) || tpl.slice(i).replace(/^\$\{[^}]*\}/, '') !== '') {
      problems.push(`${rel}: dynamic key t(\`${tpl}\`) is not covered by check-i18n.mjs DYNAMIC`);
    }
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\ncheck-i18n: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`check-i18n: OK — ${enKeys.length} keys × ${LOCALES.length} locales, ${used} t() calls, ${errorCodes.length} error codes`);
