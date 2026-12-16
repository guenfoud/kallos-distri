/**
 * Order create (/orders/new) and edit (/orders/:id/edit).
 *
 * Concurrency contract (spec §4):
 *  - Edit loads order.version and sends it as expectedVersion in the PATCH.
 *  - 409 VERSION_CONFLICT → show the conflict and a Refresh button that reloads the
 *    latest order. NO automatic retry, NO silent overwrite.
 *  - Create sends NO expectedVersion; it sends a clientUuid so a repeated submit
 *    (double click, retry after a network error) returns the same order.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { get, isApiError, patch, post } from '../api';
import { useMe } from '../auth';
import { MarketPicker, ProductPicker } from '../components/Pickers';
import { ConflictAlert, ErrorMessage, Field, Loading, Money, PageHeader, Section, TableWrap, errorText } from '../components/ui';
import { useAsync, useClientUuid, useUnsavedChangesWarning } from '../lib/hooks';
import { centimesToInput, MoneyError, orderTotals, parseDA, parsePercentBp } from '../lib/money';
import { can } from '../permissions';
import {
  DISCOUNT_TYPES,
  EDITABLE_STATUSES,
  ORDER_PAYMENT_METHODS,
  type DiscountType,
  type Market,
  type Order,
  type OrderPaymentMethod,
  type Page,
  type Product,
} from '../types';

interface Line {
  productId: string;
  name: string;
  detail: string;
  qty: string;
  /** Price the server would use without an override (market/base, or the snapshotted price on edit). */
  autoPriceCentimes: number;
  priceSource: string;
  /** Explicit unit price in DA typed by the person; '' = no override. */
  override: string;
}

interface FormState {
  lines: Line[];
  paymentMethod: OrderPaymentMethod;
  discountType: DiscountType;
  discountText: string;
  notes: string;
}

const EMPTY_FORM: FormState = { lines: [], paymentMethod: 'cash_on_delivery', discountType: 'none', discountText: '', notes: '' };

function percentText(bp: number) {
  return `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, '0')}`;
}

function formFromOrder(o: Order): FormState {
  return {
    lines: (o.items ?? []).map((i) => ({
      productId: i.productId,
      name: i.product.name,
      detail: [i.product.brand, i.product.sizeWeight].filter(Boolean).join(' · '),
      qty: String(i.qty),
      autoPriceCentimes: i.unitPriceCentimes,
      priceSource: i.priceSource,
      override: '',
    })),
    paymentMethod: o.paymentMethod,
    discountType: o.discountType,
    discountText: o.discountType === 'fixed' ? centimesToInput(o.discountValue) : o.discountType === 'percent' ? percentText(o.discountValue) : '',
    notes: o.notes ?? '',
  };
}

function lineSignature(lines: { productId: string; qty: number; unitPriceCentimes?: number }[]) {
  return JSON.stringify(lines.map((l) => [l.productId, l.qty, l.unitPriceCentimes ?? null]));
}

export default function OrderForm() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const me = useMe();
  const clientUuid = useClientUuid();
  const editing = !!id;

  // ── loading ────────────────────────────────────────────────────────────
  const [order, setOrder] = useState<Order | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loading, setLoading] = useState(editing);
  const [market, setMarket] = useState<Pick<Market, 'id' | 'name' | 'municipality' | 'wilaya'> | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [conflict, setConflict] = useState(false);
  const [refreshed, setRefreshed] = useState(false);

  const loadOrder = async () => {
    if (!id) return;
    setLoading(true);
    setLoadError(null);
    try {
      const o = await get<Order>(`/orders/${id}`);
      setOrder(o);
      setMarket(o.market);
      setForm(formFromOrder(o));
    } catch (e) {
      setLoadError(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOrder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Create: preselected market (?marketId=)
  const presetMarketId = !editing ? params.get('marketId') : null;
  const preset = useAsync(
    (signal) => (presetMarketId ? get<Market>(`/markets/${presetMarketId}`, undefined, signal) : Promise.resolve(null)),
    [presetMarketId],
  );
  useEffect(() => {
    if (preset.data && !market) setMarket(preset.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset.data]);

  // Create from an earlier order (?from=): same market, products and quantities, priced
  // again for today. Discount, payment terms and notes are not copied: they are agreed
  // per order. Products no longer sold are left out and named.
  const fromId = !editing ? params.get('from') : null;
  const [reorder, setReorder] = useState<{ number: string; skipped: string[] } | null>(null);
  const [reorderError, setReorderError] = useState<unknown>(null);
  useEffect(() => {
    if (!fromId) return;
    const ctrl = new AbortController();
    void (async () => {
      try {
        const src = await get<Order>(`/orders/${fromId}`, undefined, ctrl.signal);
        const items = src.items ?? [];
        const ids = items.map((i) => i.productId);
        const products: Product[] = [];
        for (let i = 0; i < ids.length; i += 200) {
          const chunk = ids.slice(i, i + 200).join(',');
          const page = await get<Page<Product>>('/products', { marketId: src.market.id, ids: chunk, pageSize: 200 }, ctrl.signal);
          products.push(...page.items);
        }
        const byId = new Map(products.map((p) => [p.id, p]));
        const lines: Line[] = [];
        const skipped: string[] = [];
        for (const item of items) {
          const p = byId.get(item.productId);
          if (!p) {
            skipped.push(item.product.name);
            continue;
          }
          lines.push({
            productId: p.id,
            name: p.name,
            detail: [p.brand, p.sizeWeight].filter(Boolean).join(' · '),
            qty: String(item.qty),
            autoPriceCentimes: p.effectivePriceCentimes ?? p.basePriceCentimes,
            priceSource: p.priceSource ?? 'base',
            override: '',
          });
        }
        setMarket(src.market);
        setForm((f) => ({ ...f, lines }));
        setReorder({ number: src.orderNumber, skipped });
      } catch (e) {
        if (!ctrl.signal.aborted) setReorderError(e);
      }
    })();
    return () => ctrl.abort();
  }, [fromId]);

  // ── derived ────────────────────────────────────────────────────────────
  const canEditItems = !editing || (order !== null && ((me.role === 'employee' && order.employeeId === me.id) || can(me.role, 'orders.editAnyItems')));

  const parsedLines = form.lines.map((l) => {
    const qty = Number(l.qty);
    const override = l.override.trim() ? parseDA(l.override) : undefined;
    return { line: l, qty, override, qtyOk: Number.isInteger(qty) && qty >= 1 && qty <= 1_000_000, overrideOk: override !== null && override !== 0 };
  });
  const linesValid = parsedLines.length > 0 && parsedLines.every((p) => p.qtyOk && p.overrideOk);

  const discountValue =
    form.discountType === 'none' ? 0 : form.discountType === 'fixed' ? parseDA(form.discountText) : parsePercentBp(form.discountText);
  const discountOk = discountValue !== null;

  const preview = useMemo(() => {
    if (!linesValid || !discountOk) return null;
    try {
      return {
        totals: orderTotals(
          parsedLines.map((p) => ({ qty: p.qty, unitPriceCentimes: p.override ?? p.line.autoPriceCentimes })),
          form.discountType,
          discountValue ?? 0,
        ),
        error: null,
      };
    } catch (e) {
      return { totals: null, error: e instanceof MoneyError ? e : null };
    }
  }, [parsedLines, linesValid, discountOk, form.discountType, discountValue]);

  // Closing or reloading the tab with an unsent cart / unsaved edits asks first.
  const dirty = editing
    ? order !== null && !busy && JSON.stringify(form) !== JSON.stringify(formFromOrder(order))
    : !busy && (form.lines.length > 0 || form.notes.trim() !== '');
  useUnsavedChangesWarning(dirty);

  // ── editing the cart ───────────────────────────────────────────────────
  const setLine = (productId: string, patchLine: Partial<Line>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.productId === productId ? { ...l, ...patchLine } : l)) }));
  const removeLine = (productId: string) => setForm((f) => ({ ...f, lines: f.lines.filter((l) => l.productId !== productId) }));
  const addProduct = (p: Product) =>
    setForm((f) =>
      f.lines.some((l) => l.productId === p.id)
        ? f
        : {
            ...f,
            lines: [
              ...f.lines,
              {
                productId: p.id,
                name: p.name,
                detail: [p.brand, p.sizeWeight].filter(Boolean).join(' · '),
                qty: '1',
                autoPriceCentimes: p.effectivePriceCentimes ?? p.basePriceCentimes,
                priceSource: p.priceSource ?? 'base',
                override: '',
              },
            ],
          },
    );

  const changeMarket = (m: Market | null) => {
    if (form.lines.length && !window.confirm(t('orders.changeMarketClears'))) return;
    setMarket(m);
    setForm((f) => ({ ...f, lines: [] }));
  };

  // ── submit ─────────────────────────────────────────────────────────────
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!market || !linesValid || !discountOk || preview?.error) return;
    const items = parsedLines.map((p) => ({
      productId: p.line.productId,
      qty: p.qty,
      ...(p.override !== undefined && p.override !== null ? { unitPriceCentimes: p.override } : {}),
    }));
    setBusy(true);
    setError(null);
    try {
      if (!editing) {
        const res = await post<{ order: Order; created: boolean }>('/orders', {
          marketId: market.id,
          paymentMethod: form.paymentMethod,
          discountType: form.discountType,
          discountValue: discountValue ?? 0,
          items,
          notes: form.notes,
          clientUuid,
        });
        navigate(`/orders/${res.order.id}`, { replace: true });
        return;
      }
      if (!order) return;
      const body: Record<string, unknown> = {
        expectedVersion: order.version,
        paymentMethod: form.paymentMethod,
        discountType: form.discountType,
        discountValue: discountValue ?? 0,
        notes: form.notes,
      };
      const before = lineSignature((order.items ?? []).map((i) => ({ productId: i.productId, qty: i.qty })));
      if (canEditItems && lineSignature(items) !== before) body.items = items;
      await patch<Order>(`/orders/${order.id}`, body);
      navigate(`/orders/${order.id}`);
    } catch (err) {
      if (isApiError(err, 'VERSION_CONFLICT')) {
        setConflict(true); // no retry: the person decides after seeing the latest version
      } else {
        setError(err);
      }
    } finally {
      setBusy(false);
    }
  };

  const refreshAfterConflict = async () => {
    setConflict(false);
    setError(null);
    await loadOrder();
    setRefreshed(true);
  };

  // ── render ─────────────────────────────────────────────────────────────
  if (editing && loading && !order) return <Loading />;
  if (loadError) return <ErrorMessage error={loadError} />;
  if (fromId && !reorder && !reorderError) return <Loading />;
  if (editing && order && !EDITABLE_STATUSES.includes(order.status)) {
    return (
      <>
        <PageHeader title={t('orders.editTitle', { number: order.orderNumber })} />
        <div className="alert alert-warning">{t('errors.ORDER_NOT_EDITABLE')}</div>
        <Link className="btn" to={`/orders/${order.id}`}>
          {t('orders.backToOrder')}
        </Link>
      </>
    );
  }

  const exclude = new Set(form.lines.map((l) => l.productId));
  return (
    <>
      <PageHeader
        title={editing && order ? t('orders.editTitle', { number: order.orderNumber }) : t('orders.new')}
        back={
          <Link to={editing && order ? `/orders/${order.id}` : '/orders'} className="back">
            ← {t('common.back')}
          </Link>
        }
      />
      {reorder && (
        <div className="alert alert-info">
          <p>{t('orders.reorderNotice', { number: reorder.number })}</p>
          {reorder.skipped.length > 0 && <p>{t('orders.reorderSkipped', { names: reorder.skipped.join(', ') })}</p>}
        </div>
      )}
      <ErrorMessage error={reorderError} />
      {conflict && <ConflictAlert text={t('orders.conflictText')} onRefresh={() => void refreshAfterConflict()} disabled={loading} />}
      {refreshed && !conflict && <div className="alert alert-info">{t('orders.refreshedNotice', { version: order?.version })}</div>}

      <form className="form" onSubmit={submit}>
        <Section title={t('orders.market')}>
          {editing ? (
            <MarketPicker value={market} onChange={() => undefined} disabled />
          ) : (
            <MarketPicker value={market} onChange={changeMarket} />
          )}
        </Section>

        <Section title={t('orders.items')}>
          {!canEditItems && <p className="muted small">{t('errors.CANNOT_EDIT_ITEMS')}</p>}
          {form.lines.length === 0 ? (
            <p className="muted">{t('orders.cartEmpty')}</p>
          ) : (
            <TableWrap>
              <table className="cart">
                <thead>
                  <tr>
                    <th>{t('products.name')}</th>
                    <th className="num">{t('orders.qty')}</th>
                    <th className="num">{t('orders.unitPrice')}</th>
                    <th>{t('orders.priceOverride')}</th>
                    <th className="num">{t('orders.lineTotal')}</th>
                    {canEditItems && <th />}
                  </tr>
                </thead>
                <tbody>
                  {parsedLines.map(({ line, qty, override, qtyOk, overrideOk }) => (
                    <tr key={line.productId}>
                      <td>
                        {line.name}
                        {line.detail && <div className="muted small">{line.detail}</div>}
                      </td>
                      <td className="num">
                        <input
                          className="qty"
                          type="number"
                          min={1}
                          max={1_000_000}
                          step={1}
                          value={line.qty}
                          disabled={!canEditItems}
                          aria-invalid={!qtyOk}
                          aria-label={t('orders.qty')}
                          onChange={(e) => setLine(line.productId, { qty: e.target.value })}
                        />
                      </td>
                      <td className="num">
                        <Money c={line.autoPriceCentimes} />
                        <div className="muted small">{t(`priceSource.${line.priceSource}`)}</div>
                      </td>
                      <td>
                        <input
                          className="price"
                          inputMode="decimal"
                          dir="ltr"
                          placeholder={t('orders.noOverride')}
                          value={line.override}
                          disabled={!canEditItems}
                          aria-invalid={!overrideOk}
                          aria-label={t('orders.priceOverride')}
                          onChange={(e) => setLine(line.productId, { override: e.target.value })}
                        />
                      </td>
                      <td className="num">{qtyOk && overrideOk ? <Money c={qty * (override ?? line.autoPriceCentimes)} /> : '—'}</td>
                      {canEditItems && (
                        <td>
                          <button type="button" className="btn btn-small btn-danger-outline" onClick={() => removeLine(line.productId)}>
                            {t('common.remove')}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
          {canEditItems && market && (
            <details className="add-products" open={form.lines.length === 0}>
              <summary>{t('orders.addProducts')}</summary>
              <ProductPicker marketId={market.id} exclude={exclude} onPick={addProduct} />
            </details>
          )}
          {!market && <p className="muted small">{t('orders.pickMarketFirst')}</p>}
        </Section>

        <Section title={t('orders.terms')}>
          <div className="grid-2">
            <Field label={t('orders.paymentMethod')} required>
              {(fid) => (
                <select id={fid} value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as OrderPaymentMethod })}>
                  {ORDER_PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {t(`orderPayment.${m}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t('orders.discountType')}>
              {(fid) => (
                <select
                  id={fid}
                  value={form.discountType}
                  onChange={(e) => setForm({ ...form, discountType: e.target.value as DiscountType, discountText: '' })}
                >
                  {DISCOUNT_TYPES.map((d) => (
                    <option key={d} value={d}>
                      {t(`discountType.${d}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {form.discountType !== 'none' && (
              <Field
                label={form.discountType === 'fixed' ? t('orders.discountDA') : t('orders.discountPercent')}
                hint={!discountOk ? t('errors.INVALID_DISCOUNT') : undefined}
                required
              >
                {(fid) => (
                  <input
                    id={fid}
                    inputMode="decimal"
                    dir="ltr"
                    value={form.discountText}
                    aria-invalid={!discountOk}
                    onChange={(e) => setForm({ ...form, discountText: e.target.value })}
                    required
                  />
                )}
              </Field>
            )}
          </div>
          <Field label={t('orders.notes')}>
            {(fid) => <textarea id={fid} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={1000} rows={3} />}
          </Field>
        </Section>

        <Section title={t('orders.totals')}>
          {preview?.totals ? (
            <dl className="totals">
              <dt>{t('orders.subtotal')}</dt>
              <dd>
                <Money c={preview.totals.subtotalCentimes} />
              </dd>
              <dt>{t('orders.discount')}</dt>
              <dd>
                <Money c={-preview.totals.discountCentimes} />
              </dd>
              <dt>{t('orders.total')}</dt>
              <dd>
                <Money c={preview.totals.totalCentimes} strong />
              </dd>
            </dl>
          ) : preview?.error ? (
            <div className="alert alert-error">{errorText(preview.error)}</div>
          ) : (
            <p className="muted">—</p>
          )}
          <p className="muted small">{t('orders.previewNote')}</p>
        </Section>

        <ErrorMessage error={error} />
        <div className="form-actions sticky-actions">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || conflict || !market || !linesValid || !discountOk || !!preview?.error}
          >
            {busy ? t('common.saving') : editing ? t('orders.saveChanges') : t('orders.submitOrder')}
          </button>
          {editing && order && (
            <Link className="btn" to={`/orders/${order.id}`}>
              {t('common.cancel')}
            </Link>
          )}
        </div>
      </form>
    </>
  );
}
