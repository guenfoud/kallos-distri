import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { fileUrl, get, isApiError, post } from '../api';
import { useMe } from '../auth';
import { ImageInput } from '../components/Pickers';
import { Async, ConflictAlert, Empty, ErrorMessage, Field, Loading, Money, OrderStatusBadge, PageHeader, Pager, Section, TableWrap } from '../components/ui';
import { fmtDateTime, fmtInt } from '../lib/format';
import { useAsync, useDebounced, useFilters } from '../lib/hooks';
import { formatPercentBp } from '../lib/money';
import { can } from '../permissions';
import { EDITABLE_STATUSES, ORDER_STATUSES, type Order, type Page } from '../types';

const FILTERS = ['status', 'search', 'employeeId', 'marketId', 'from', 'to', 'mine'] as const;

export default function OrdersList() {
  const { t } = useTranslation();
  const me = useMe();
  const { values, page, set } = useFilters(FILTERS);
  const [search, setSearch] = useState(values.search);
  const debounced = useDebounced(search);
  useEffect(() => {
    if (debounced !== values.search) set({ search: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  const readAll = can(me.role, 'orders.readAll');
  const employees = useAsync(
    (signal) =>
      readAll && can(me.role, 'users.read')
        ? get<{ items: { id: string; displayName: string }[] }>('/users/employees', undefined, signal)
        : Promise.resolve({ items: [] }),
    [readAll],
  );
  const state = useAsync(
    (signal) =>
      get<Page<Order>>(
        '/orders',
        {
          status: values.status,
          search: values.search,
          employeeId: values.employeeId,
          marketId: values.marketId,
          from: values.from,
          to: values.to,
          mine: values.mine === '1' ? 'true' : undefined,
          page,
          pageSize: 50,
        },
        signal,
      ),
    [values.status, values.search, values.employeeId, values.marketId, values.from, values.to, values.mine, page],
  );

  return (
    <>
      <PageHeader
        title={t('nav.orders')}
        actions={
          can(me.role, 'orders.create') && (
            <Link className="btn btn-primary" to="/orders/new">
              {t('orders.new')}
            </Link>
          )
        }
      />
      <div className="filters">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('orders.searchPlaceholder')} aria-label={t('common.search')} />
        <select value={values.status} onChange={(e) => set({ status: e.target.value })} aria-label={t('orders.status')}>
          <option value="">{t('orders.anyStatus')}</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`orderStatus.${s}`)}
            </option>
          ))}
        </select>
        {employees.data && employees.data.items.length > 0 && (
          <select value={values.employeeId} onChange={(e) => set({ employeeId: e.target.value })} aria-label={t('orders.employee')}>
            <option value="">{t('visits.anyEmployee')}</option>
            {employees.data.items.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName}
              </option>
            ))}
          </select>
        )}
        <label className="inline">
          {t('common.from')} <input type="date" value={values.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="inline">
          {t('common.to')} <input type="date" value={values.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
        {me.role === 'ceo' && (
          <label className="check">
            <input type="checkbox" checked={values.mine === '1'} onChange={(e) => set({ mine: e.target.checked ? '1' : '' })} />
            {t('orders.mine')}
          </label>
        )}
        {values.marketId && (
          <button type="button" className="btn btn-small" onClick={() => set({ marketId: '' })}>
            {t('orders.allMarkets')}
          </button>
        )}
      </div>
      <Async state={state}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty />
          ) : (
            <>
              <TableWrap>
                <table>
                  <thead>
                    <tr>
                      <th>{t('orders.number')}</th>
                      <th>{t('common.date')}</th>
                      <th>{t('orders.market')}</th>
                      {readAll && <th>{t('orders.employee')}</th>}
                      <th>{t('orders.status')}</th>
                      <th className="num">{t('orders.itemsCount')}</th>
                      <th className="num">{t('orders.total')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((o) => (
                      <tr key={o.id}>
                        <td>
                          <Link to={`/orders/${o.id}`}>{o.orderNumber}</Link>
                        </td>
                        <td>{fmtDateTime(o.createdAt)}</td>
                        <td>{o.market.name}</td>
                        {readAll && <td>{o.employee.displayName}</td>}
                        <td>
                          <OrderStatusBadge status={o.status} />
                        </td>
                        <td className="num">{fmtInt(o._count?.items ?? 0)}</td>
                        <td className="num">
                          <Money c={o.totalCentimes} />
                        </td>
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
    </>
  );
}

type Pending = null | 'reject' | 'cancel' | 'deliver';

export function OrderDetail() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const me = useMe();
  const state = useAsync((signal) => get<Order>(`/orders/${id}`, undefined, signal), [id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);

  const order = state.data;
  if (state.error) return <ErrorMessage error={state.error} />;
  if (!order) return <Loading />;

  const transition = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    setError(null);
    try {
      // expectedVersion = the version on screen; a concurrent change gives 409 instead of overwriting it.
      const updated = await post<Order>(`/orders/${order.id}/${action}`, { expectedVersion: order.version, ...extra });
      state.setData(updated);
      setPending(null);
      setNote('');
      setPhoto(null);
    } catch (err) {
      if (isApiError(err, 'VERSION_CONFLICT')) setConflict(true);
      else setError(err);
    } finally {
      setBusy(false);
    }
  };

  const refresh = () => {
    setConflict(false);
    setError(null);
    state.reload();
  };

  const isOwner = me.role === 'employee' && order.employeeId === me.id;
  const editable = EDITABLE_STATUSES.includes(order.status);
  const processor = can(me.role, 'orders.process');
  const canEdit = editable && can(me.role, 'orders.edit') && (me.role !== 'employee' || isOwner);
  const canCancel = editable && (isOwner || can(me.role, 'orders.cancelAny'));
  const canResubmit = order.status === 'rejected' && (isOwner || me.role === 'ceo');
  const payable = ['approved', 'prepared', 'delivered'].includes(order.status);

  return (
    <>
      <PageHeader
        title={
          <>
            {order.orderNumber} <OrderStatusBadge status={order.status} />
          </>
        }
        back={
          <Link to="/orders" className="back">
            ← {t('nav.orders')}
          </Link>
        }
        actions={
          <>
            {canEdit && (
              <Link className="btn" to={`/orders/${order.id}/edit`}>
                {t('common.edit')}
              </Link>
            )}
            {order.invoice && (
              <Link className="btn" to={`/orders/${order.id}/invoice`}>
                {t('orders.invoice')}
              </Link>
            )}
            {payable && can(me.role, 'payments.create') && (
              <Link className="btn" to={`/payments/new?orderId=${order.id}`}>
                {t('payments.record')}
              </Link>
            )}
            {can(me.role, 'orders.create') && order.market.isActive !== false && (
              <Link className="btn" to={`/orders/new?from=${order.id}`}>
                {t('orders.reorder')}
              </Link>
            )}
          </>
        }
      />
      {conflict && <ConflictAlert text={t('orders.conflictTextAction')} onRefresh={refresh} disabled={state.loading} />}
      <ErrorMessage error={error} />

      {(processor || canResubmit || canCancel) && !conflict && (
        <Section title={t('orders.actions')}>
          <div className="row">
            {processor && order.status === 'submitted' && (
              <>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void transition('approve')}>
                  {t('orders.approve')}
                </button>
                <button type="button" className="btn btn-danger-outline" disabled={busy} onClick={() => setPending('reject')}>
                  {t('orders.reject')}
                </button>
              </>
            )}
            {processor && order.status === 'approved' && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void transition('prepare')}>
                {t('orders.prepare')}
              </button>
            )}
            {processor && order.status === 'prepared' && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setPending('deliver')}>
                {t('orders.deliver')}
              </button>
            )}
            {canResubmit && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void transition('submit')}>
                {t('orders.resubmit')}
              </button>
            )}
            {canCancel && (
              <button type="button" className="btn btn-danger-outline" disabled={busy} onClick={() => setPending('cancel')}>
                {t('orders.cancelOrder')}
              </button>
            )}
          </div>
          {pending === 'reject' && (
            <form
              className="form"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                void transition('reject', { note });
              }}
            >
              <Field label={t('orders.rejectNote')} required>
                {(fid) => <textarea id={fid} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} required />}
              </Field>
              <div className="form-actions">
                <button type="submit" className="btn btn-danger" disabled={busy || !note.trim()}>
                  {t('orders.reject')}
                </button>
                <button type="button" className="btn" onClick={() => setPending(null)}>
                  {t('common.back')}
                </button>
              </div>
            </form>
          )}
          {pending === 'cancel' && (
            <form
              className="form"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                void transition('cancel', { reason: note });
              }}
            >
              <Field label={t('orders.cancelReason')}>
                {(fid) => <textarea id={fid} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} />}
              </Field>
              <div className="form-actions">
                <button type="submit" className="btn btn-danger" disabled={busy}>
                  {t('orders.confirmCancel')}
                </button>
                <button type="button" className="btn" onClick={() => setPending(null)}>
                  {t('common.back')}
                </button>
              </div>
            </form>
          )}
          {pending === 'deliver' && (
            <form
              className="form"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (photo) void transition('deliver', { deliveryPhotoPath: photo });
              }}
            >
              <Field label={t('orders.deliveryPhoto')} required hint={t('orders.deliveryPhotoHint')}>
                {(fid) => <ImageInput id={fid} value={photo} onChange={setPhoto} label={t('orders.deliveryPhoto')} />}
              </Field>
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={busy || !photo}>
                  {t('orders.confirmDeliver')}
                </button>
                <button type="button" className="btn" onClick={() => setPending(null)}>
                  {t('common.back')}
                </button>
              </div>
            </form>
          )}
        </Section>
      )}

      {order.rejectionNote && order.status === 'rejected' && (
        <div className="alert alert-warning">
          <strong>{t('orders.rejectedBecause')}</strong> {order.rejectionNote}
        </div>
      )}

      <Section title={t('orders.details')}>
        <dl className="details">
          <dt>{t('orders.market')}</dt>
          <dd>
            <Link to={`/markets/${order.market.id}`}>{order.market.name}</Link>
          </dd>
          <dt>{t('orders.employee')}</dt>
          <dd>{order.employee.displayName}</dd>
          <dt>{t('common.date')}</dt>
          <dd>{fmtDateTime(order.createdAt)}</dd>
          <dt>{t('orders.paymentMethod')}</dt>
          <dd>{t(`orderPayment.${order.paymentMethod}`)}</dd>
          <dt>{t('orders.discount')}</dt>
          <dd>
            {order.discountType === 'none' ? (
              t('discountType.none')
            ) : order.discountType === 'percent' ? (
              <bdi dir="ltr">{formatPercentBp(order.discountValue)}</bdi>
            ) : (
              <Money c={order.discountValue} />
            )}
          </dd>
          {order.invoice && (
            <>
              <dt>{t('orders.invoice')}</dt>
              <dd>{order.invoice.invoiceNumber}</dd>
            </>
          )}
          {order.notes && (
            <>
              <dt>{t('orders.notes')}</dt>
              <dd className="pre">{order.notes}</dd>
            </>
          )}
          {order.cancelReason && (
            <>
              <dt>{t('orders.cancelReason')}</dt>
              <dd>{order.cancelReason}</dd>
            </>
          )}
          {order.deliveredAt && (
            <>
              <dt>{t('orders.deliveredAt')}</dt>
              <dd>{fmtDateTime(order.deliveredAt)}</dd>
            </>
          )}
          {order.deliveryPhotoPath && (
            <>
              <dt>{t('orders.deliveryPhoto')}</dt>
              <dd>
                <a href={fileUrl(order.deliveryPhotoPath)} target="_blank" rel="noopener noreferrer">
                  <img className="thumb-large" src={fileUrl(order.deliveryPhotoPath)} alt={t('orders.deliveryPhoto')} />
                </a>
              </dd>
            </>
          )}
          <dt>{t('orders.version')}</dt>
          <dd>{order.version}</dd>
        </dl>
      </Section>

      <Section title={t('orders.items')}>
        <TableWrap>
          <table>
            <thead>
              <tr>
                <th>{t('products.name')}</th>
                <th className="num">{t('orders.qty')}</th>
                <th className="num">{t('orders.unitPrice')}</th>
                <th className="num">{t('orders.lineTotal')}</th>
              </tr>
            </thead>
            <tbody>
              {(order.items ?? []).map((i) => (
                <tr key={i.id}>
                  <td>
                    <Link to={`/products/${i.productId}`}>{i.product.name}</Link>
                    <div className="muted small">
                      {[i.product.brand, i.product.sizeWeight].filter(Boolean).join(' · ')}
                      {i.priceSource === 'explicit' && ` · ${t('priceSource.explicit')}`}
                    </div>
                  </td>
                  <td className="num">{fmtInt(i.qty)}</td>
                  <td className="num">
                    <Money c={i.unitPriceCentimes} />
                  </td>
                  <td className="num">
                    <Money c={i.lineTotalCentimes} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>{t('orders.subtotal')}</td>
                <td className="num">
                  <Money c={order.subtotalCentimes} />
                </td>
              </tr>
              <tr>
                <td colSpan={3}>{t('orders.discount')}</td>
                <td className="num">
                  <Money c={-order.discountCentimes} />
                </td>
              </tr>
              <tr>
                <td colSpan={3}>
                  <strong>{t('orders.total')}</strong>
                </td>
                <td className="num">
                  <Money c={order.totalCentimes} strong />
                </td>
              </tr>
            </tfoot>
          </table>
        </TableWrap>
      </Section>

      <Section title={t('orders.history')}>
        {(order.statusEvents ?? []).length === 0 ? (
          <Empty />
        ) : (
          <ol className="timeline">
            {(order.statusEvents ?? []).map((ev) => (
              <li key={ev.id}>
                <span className="muted small">{fmtDateTime(ev.createdAt)}</span> —{' '}
                {ev.fromStatus ? `${t(`orderStatus.${ev.fromStatus}`)} → ` : ''}
                <strong>{t(`orderStatus.${ev.toStatus}`)}</strong> · {ev.actor.displayName}
                {ev.note && <div className="small pre">{ev.note}</div>}
              </li>
            ))}
          </ol>
        )}
      </Section>
    </>
  );
}
