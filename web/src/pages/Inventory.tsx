import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { get, post } from '../api';
import { useMe } from '../auth';
import { ProductPicker } from '../components/Pickers';
import { Async, Badge, Empty, ErrorMessage, Field, PageHeader, Pager, Section, SubmitBar, TableWrap } from '../components/ui';
import { fmtDate, fmtDateTime, fmtInt } from '../lib/format';
import { useAsync, useClientUuid, useDebounced, useFilters } from '../lib/hooks';
import { can } from '../permissions';
import {
  MOVEMENT_TYPES,
  NEGATIVE_ONLY,
  POSITIVE_ONLY,
  type Batch,
  type ExpiringBatch,
  type InventoryRow,
  type MovementType,
  type Page,
  type Product,
  type StockMovement,
} from '../types';

const FILTERS = ['type', 'from', 'to', 'productId'] as const;

export default function InventoryPage() {
  const { t } = useTranslation();
  const me = useMe();
  const { values, page, set } = useFilters(FILTERS);
  const [days, setDays] = useState(30);
  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const q = useDebounced(search.trim().toLowerCase());
  const summary = useAsync((signal) => get<{ items: InventoryRow[] }>('/inventory', undefined, signal), []);
  const expiring = useAsync((signal) => get<{ items: ExpiringBatch[] }>('/inventory/expiring', { days }, signal), [days]);
  const movements = useAsync(
    (signal) => get<Page<StockMovement>>('/inventory/movements', { ...values, page, pageSize: 50 }, signal),
    [values.type, values.from, values.to, values.productId, page],
  );
  const rows = useMemo(
    () =>
      (summary.data?.items ?? []).filter(
        (r) => (!lowOnly || r.lowStock) && (!q || r.name.toLowerCase().includes(q) || (r.brand ?? '').toLowerCase().includes(q)),
      ),
    [summary.data, q, lowOnly],
  );

  return (
    <>
      <PageHeader
        title={t('nav.inventory')}
        actions={
          can(me.role, 'inventory.write') && (
            <Link className="btn btn-primary" to="/inventory/movements/new">
              {t('inventory.newMovement')}
            </Link>
          )
        }
      />
      <Section title={t('inventory.stockTitle')}>
        <div className="filters">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('products.searchPlaceholder')} aria-label={t('common.search')} />
          <label className="check">
            <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
            {t('inventory.lowOnly')}
          </label>
        </div>
        <Async state={summary}>
          {() =>
            rows.length === 0 ? (
              <Empty />
            ) : (
              <TableWrap>
                <table>
                  <thead>
                    <tr>
                      <th>{t('products.name')}</th>
                      <th>{t('products.category')}</th>
                      <th className="num">{t('inventory.onHand')}</th>
                      <th className="num">{t('products.lowStockThreshold')}</th>
                      <th>{t('inventory.nearestExpiry')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.productId}>
                        <td>
                          <Link to={`/products/${r.productId}`}>{r.name}</Link>
                          {r.brand && <span className="muted small"> · {r.brand}</span>}
                        </td>
                        <td>{r.category?.name ?? '—'}</td>
                        <td className="num">
                          {fmtInt(r.qtyOnHand)} {r.lowStock && <Badge tone="warn">{t('inventory.low')}</Badge>}
                        </td>
                        <td className="num">{r.lowStockThreshold ?? '—'}</td>
                        <td>{fmtDate(r.nearestExpiry)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )
          }
        </Async>
      </Section>

      <Section
        title={t('inventory.expiringTitle')}
        actions={
          <label className="inline small">
            {t('inventory.withinDays')}{' '}
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[7, 30, 60, 90, 180].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        }
      >
        <Async state={expiring}>
          {(data) =>
            data.items.length === 0 ? (
              <Empty>{t('inventory.noneExpiring')}</Empty>
            ) : (
              <TableWrap>
                <table>
                  <thead>
                    <tr>
                      <th>{t('products.name')}</th>
                      <th>{t('batches.code')}</th>
                      <th>{t('batches.expiry')}</th>
                      <th className="num">{t('inventory.onHand')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <Link to={`/products/${b.productId}`}>{b.product.name}</Link>
                        </td>
                        <td>{b.code ?? '—'}</td>
                        <td>
                          {fmtDate(b.expiryDate)} {b.expired && <Badge tone="bad">{t('inventory.expired')}</Badge>}
                        </td>
                        <td className="num">{fmtInt(b.qtyOnHand)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )
          }
        </Async>
      </Section>

      <Section title={t('inventory.movementsTitle')}>
        <div className="filters">
          <select value={values.type} onChange={(e) => set({ type: e.target.value })} aria-label={t('inventory.type')}>
            <option value="">{t('inventory.anyType')}</option>
            {MOVEMENT_TYPES.map((m) => (
              <option key={m} value={m}>
                {t(`movementType.${m}`)}
              </option>
            ))}
          </select>
          <label className="inline">
            {t('common.from')} <input type="date" value={values.from} onChange={(e) => set({ from: e.target.value })} />
          </label>
          <label className="inline">
            {t('common.to')} <input type="date" value={values.to} onChange={(e) => set({ to: e.target.value })} />
          </label>
          {values.productId && (
            <button type="button" className="btn btn-small" onClick={() => set({ productId: '' })}>
              {t('inventory.allProducts')}
            </button>
          )}
        </div>
        <Async state={movements}>
          {(data) =>
            data.items.length === 0 ? (
              <Empty />
            ) : (
              <>
                <TableWrap>
                  <table>
                    <thead>
                      <tr>
                        <th>{t('common.date')}</th>
                        <th>{t('products.name')}</th>
                        <th>{t('inventory.type')}</th>
                        <th className="num">{t('inventory.qty')}</th>
                        <th className="num">{t('inventory.balanceAfter')}</th>
                        <th>{t('inventory.reason')}</th>
                        <th>{t('common.by')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((m) => (
                        <tr key={m.id}>
                          <td>{fmtDateTime(m.createdAt)}</td>
                          <td>
                            <button type="button" className="link" onClick={() => set({ productId: m.productId })}>
                              {m.product.name}
                            </button>
                            {m.batch && <div className="muted small">{m.batch.code ?? fmtDate(m.batch.expiryDate)}</div>}
                          </td>
                          <td>{t(`movementType.${m.type}`)}</td>
                          <td className={`num ${m.qty < 0 ? 'neg' : 'pos'}`}>
                            <bdi dir="ltr">{m.qty > 0 ? `+${m.qty}` : m.qty}</bdi>
                          </td>
                          <td className="num">{fmtInt(m.balanceAfter)}</td>
                          <td>{m.reason ?? '—'}</td>
                          <td>{m.user.displayName}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
                <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => set({ page: String(p) })} />
              </>
            )
          }
        </Async>
      </Section>
    </>
  );
}

/** /inventory/movements/new — one ledger entry (append-only; corrections are new entries). */
export function MovementForm() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const clientUuid = useClientUuid();
  const [product, setProduct] = useState<Product | null>(null);
  const [batchId, setBatchId] = useState('');
  const [type, setType] = useState<MovementType>('in_manual');
  const [direction, setDirection] = useState<1 | -1>(1);
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const presetId = params.get('productId');
  useEffect(() => {
    if (!presetId) return;
    const ctrl = new AbortController();
    get<Product>(`/products/${presetId}`, undefined, ctrl.signal)
      .then(setProduct)
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [presetId]);

  const batches = useAsync(
    (signal) =>
      product ? get<{ items: (Batch & { qtyOnHand: number })[] }>(`/products/${product.id}/batches`, undefined, signal) : Promise.resolve({ items: [] }),
    [product?.id],
  );

  const sign: 1 | -1 = POSITIVE_ONLY.includes(type) ? 1 : NEGATIVE_ONLY.includes(type) ? -1 : direction;
  const amount = Number(qty);
  const valid = !!product && Number.isInteger(amount) && amount > 0;
  const reasonRequired = sign < 0 || type === 'correction' || type === 'return_adjustment';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || !product) return;
    setBusy(true);
    setError(null);
    try {
      await post('/inventory/movements', {
        productId: product.id,
        batchId: batchId || null,
        qty: sign * amount,
        type,
        reason: reason || null,
        clientUuid,
      });
      navigate(`/inventory?productId=${product.id}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('inventory.newMovement')}
        back={
          <Link to="/inventory" className="back">
            ← {t('nav.inventory')}
          </Link>
        }
      />
      <form className="card form" onSubmit={submit}>
        <Field label={t('products.name')} required>
          {() =>
            product ? (
              <div className="picked">
                <span>
                  <strong>{product.name}</strong>
                  {product.stock && (
                    <span className="muted">
                      {' '}
                      · {t('inventory.onHand')}: {fmtInt(product.stock.qtyOnHand)}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => {
                    setProduct(null);
                    setBatchId('');
                  }}
                >
                  {t('common.change')}
                </button>
              </div>
            ) : (
              <ProductPicker exclude={new Set()} onPick={setProduct} />
            )
          }
        </Field>
        {product && (
          <Field label={t('batches.title')}>
            {(id) => (
              <select id={id} value={batchId} onChange={(e) => setBatchId(e.target.value)}>
                <option value="">{t('batches.noBatch')}</option>
                {batches.data?.items.map((b) => (
                  <option key={b.id} value={b.id}>
                    {(b.code ?? '—') + ' · ' + fmtDate(b.expiryDate) + ' · ' + fmtInt(b.qtyOnHand)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <div className="grid-2">
          <Field label={t('inventory.type')} required>
            {(id) => (
              <select id={id} value={type} onChange={(e) => setType(e.target.value as MovementType)}>
                {MOVEMENT_TYPES.map((m) => (
                  <option key={m} value={m}>
                    {t(`movementType.${m}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t('inventory.qty')} required>
            {(id) => <input id={id} type="number" min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} required />}
          </Field>
        </div>
        {!POSITIVE_ONLY.includes(type) && !NEGATIVE_ONLY.includes(type) && (
          <fieldset>
            <legend>{t('inventory.direction')}</legend>
            <label className="check">
              <input type="radio" name="direction" checked={direction === 1} onChange={() => setDirection(1)} />
              {t('inventory.add')}
            </label>
            <label className="check">
              <input type="radio" name="direction" checked={direction === -1} onChange={() => setDirection(-1)} />
              {t('inventory.remove')}
            </label>
          </fieldset>
        )}
        <p className="muted">
          {t('inventory.effect')}:{' '}
          <strong>
            <bdi dir="ltr">{valid ? `${sign > 0 ? '+' : '−'}${amount}` : '—'}</bdi>
          </strong>
        </p>
        <Field label={t('inventory.reason')} required={reasonRequired} hint={reasonRequired ? t('inventory.reasonRequired') : undefined}>
          {(id) => <input id={id} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required={reasonRequired} />}
        </Field>
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={t('inventory.record')} />
      </form>
    </>
  );
}
