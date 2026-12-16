import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { del, fileUrl, get, patch, post, put } from '../api';
import { useMe } from '../auth';
import { ImageInput, ProductPicker } from '../components/Pickers';
import { Async, Empty, ErrorMessage, Field, Money, OrderStatusBadge, PageHeader, Section, TableWrap, VisitStatusBadge } from '../components/ui';
import { fmtDate, fmtDateTime } from '../lib/format';
import { newUuid, useAsync } from '../lib/hooks';
import { parseDA } from '../lib/money';
import { can } from '../permissions';
import type { InvoiceBalance, Market, MarketNote, MarketPrice, Order, Page, Product, Visit } from '../types';

export default function MarketDetail() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const market = useAsync((signal) => get<Market>(`/markets/${id}`, undefined, signal), [id]);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  };

  const checkIn = () =>
    run(async () => {
      await post('/visits/checkin', { marketId: id, clientUuid: newUuid() });
      navigate('/visits');
    });

  return (
    <Async state={market}>
      {(m) => {
        const canEdit =
          can(me.role, 'markets.update') && (me.role !== 'employee' || m.createdById === me.id || m.responsibleEmployeeId === me.id);
        return (
          <>
            <PageHeader
              title={m.name}
              back={
                <Link to="/markets" className="back">
                  ← {t('nav.markets')}
                </Link>
              }
              actions={
                <>
                  {m.isActive && can(me.role, 'visits.checkin') && (
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void checkIn()}>
                      {t('visits.checkinHere')}
                    </button>
                  )}
                  {m.isActive && can(me.role, 'orders.create') && (
                    <Link className="btn" to={`/orders/new?marketId=${m.id}`}>
                      {t('orders.new')}
                    </Link>
                  )}
                  {canEdit && (
                    <Link className="btn" to={`/markets/${m.id}/edit`}>
                      {t('common.edit')}
                    </Link>
                  )}
                  {can(me.role, 'markets.archive') &&
                    (m.isActive ? (
                      <button
                        type="button"
                        className="btn btn-danger-outline"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(t('markets.confirmArchive', { name: m.name })))
                            void run(async () => market.setData(await post<Market>(`/markets/${m.id}/archive`)));
                        }}
                      >
                        {t('markets.archive')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void run(async () => market.setData(await post<Market>(`/markets/${m.id}/reactivate`)))}
                      >
                        {t('markets.reactivate')}
                      </button>
                    ))}
                </>
              }
            />
            <ErrorMessage error={actionError} />
            {!m.isActive && (
              <div className="alert alert-warning">
                {t('markets.archivedOn', { date: fmtDate(m.archivedAt), by: m.archivedBy?.displayName ?? '—' })}
              </div>
            )}
            <Section title={t('markets.details')}>
              <dl className="details">
                <dt>{t('markets.owner')}</dt>
                <dd>{m.ownerName ?? '—'}</dd>
                <dt>{t('markets.phone')}</dt>
                <dd>{m.phone ? <a href={`tel:${m.phone}`} dir="ltr">{m.phone}</a> : '—'}</dd>
                <dt>{t('markets.address')}</dt>
                <dd>{m.address ?? '—'}</dd>
                <dt>{t('markets.place')}</dt>
                <dd>{[m.municipality, m.wilaya].filter(Boolean).join(', ') || '—'}</dd>
                <dt>{t('markets.location')}</dt>
                <dd>
                  {m.lat !== null && m.lng !== null ? (
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${m.lat}&mlon=${m.lng}#map=17/${m.lat}/${m.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="ltr"
                    >
                      {m.lat.toFixed(5)}, {m.lng.toFixed(5)}
                    </a>
                  ) : (
                    '—'
                  )}
                </dd>
                <dt>{t('markets.responsible')}</dt>
                <dd>{m.responsibleEmployee?.displayName ?? '—'}</dd>
                <dt>{t('markets.createdBy')}</dt>
                <dd>
                  {m.createdBy?.displayName ?? '—'} · {fmtDate(m.createdAt)}
                </dd>
              </dl>
              {can(me.role, 'markets.assign') && m.isActive && <AssignForm market={m} onSaved={(mm) => market.setData(mm)} />}
            </Section>
            <NotesSection market={m} />
            <PricesSection market={m} />
            {can(me.role, 'debts.read') && <DebtSection marketId={m.id} />}
            <RecentOrders marketId={m.id} />
            {can(me.role, 'visits.read') && <RecentVisits marketId={m.id} />}
          </>
        );
      }}
    </Async>
  );
}

function AssignForm({ market, onSaved }: { market: Market; onSaved: (m: Market) => void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(market.responsibleEmployeeId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const employees = useAsync((signal) => get<{ items: { id: string; displayName: string }[] }>('/users/employees', undefined, signal), []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await post<Market>(`/markets/${market.id}/assign`, { responsibleEmployeeId: value || null }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="inline-form" onSubmit={submit}>
      <Field label={t('markets.assign')}>
        {(id) => (
          <select id={id} value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">{t('markets.noResponsible')}</option>
            {employees.data?.items.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName}
              </option>
            ))}
          </select>
        )}
      </Field>
      <button type="submit" className="btn" disabled={busy || value === (market.responsibleEmployeeId ?? '')}>
        {t('common.save')}
      </button>
      <ErrorMessage error={error} />
    </form>
  );
}

function NotesSection({ market }: { market: Market }) {
  const { t } = useTranslation();
  const me = useMe();
  const notes = useAsync((signal) => get<{ items: MarketNote[] }>(`/markets/${market.id}/notes`, undefined, signal), [market.id]);
  const [content, setContent] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; content: string; photoPath: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      notes.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await post(`/markets/${market.id}/notes`, { content, photoPath: photo, clientUuid: newUuid() });
      setContent('');
      setPhoto(null);
    });
  };

  const saveEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    void run(async () => {
      await patch(`/market-notes/${editing.id}`, { content: editing.content, photoPath: editing.photoPath });
      setEditing(null);
    });
  };

  return (
    <Section title={t('notes.title')}>
      <ErrorMessage error={error} />
      {can(me.role, 'notes.write') && market.isActive && (
        <form className="form" onSubmit={add}>
          <Field label={t('notes.new')}>
            {(id) => <textarea id={id} value={content} onChange={(e) => setContent(e.target.value)} maxLength={4000} rows={3} required />}
          </Field>
          <ImageInput value={photo} onChange={setPhoto} label={t('common.photo')} />
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy || !content.trim()}>
              {t('notes.add')}
            </button>
          </div>
        </form>
      )}
      <Async state={notes}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty>{t('notes.none')}</Empty>
          ) : (
            <ul className="notes">
              {data.items.map((n) =>
                editing?.id === n.id ? (
                  <li key={n.id}>
                    <form className="form" onSubmit={saveEdit}>
                      <textarea
                        value={editing.content}
                        onChange={(e) => setEditing({ ...editing, content: e.target.value })}
                        maxLength={4000}
                        rows={3}
                        aria-label={t('notes.content')}
                        required
                      />
                      <ImageInput value={editing.photoPath} onChange={(p) => setEditing({ ...editing, photoPath: p })} label={t('common.photo')} />
                      <div className="form-actions">
                        <button type="submit" className="btn btn-primary" disabled={busy || !editing.content.trim()}>
                          {t('common.save')}
                        </button>
                        <button type="button" className="btn" onClick={() => setEditing(null)}>
                          {t('common.cancel')}
                        </button>
                      </div>
                    </form>
                  </li>
                ) : (
                  <li key={n.id}>
                    <p className="pre">{n.content}</p>
                    {n.photoPath && (
                      <a href={fileUrl(n.photoPath)} target="_blank" rel="noopener noreferrer">
                        <img className="thumb-large" src={fileUrl(n.photoPath)} alt={t('common.photo')} loading="lazy" />
                      </a>
                    )}
                    <p className="muted small">
                      {n.author.displayName} · {fmtDateTime(n.createdAt)}
                      {n.editedAt && ` · ${t('notes.editedBy', { name: n.editedBy?.displayName ?? '—', date: fmtDateTime(n.editedAt) })}`}
                    </p>
                    <div className="row">
                      {can(me.role, 'notes.write') && market.isActive && (
                        <button type="button" className="btn btn-small" onClick={() => setEditing({ id: n.id, content: n.content, photoPath: n.photoPath })}>
                          {t('common.edit')}
                        </button>
                      )}
                      {(n.authorId === me.id || can(me.role, 'notes.deleteAny')) && (
                        <button
                          type="button"
                          className="btn btn-small btn-danger-outline"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(t('notes.confirmDelete'))) void run(() => del(`/market-notes/${n.id}`));
                          }}
                        >
                          {t('common.delete')}
                        </button>
                      )}
                    </div>
                  </li>
                ),
              )}
            </ul>
          )
        }
      </Async>
    </Section>
  );
}

function PricesSection({ market }: { market: Market }) {
  const { t } = useTranslation();
  const me = useMe();
  const prices = useAsync((signal) => get<{ items: MarketPrice[] }>(`/markets/${market.id}/prices`, undefined, signal), [market.id]);
  const [product, setProduct] = useState<Product | null>(null);
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [priceError, setPriceError] = useState(false);
  const manage = can(me.role, 'prices.manage');

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      prices.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const centimes = parseDA(price);
    setPriceError(!centimes);
    if (!product || !centimes) return;
    void run(async () => {
      await put(`/markets/${market.id}/prices/${product.id}`, { priceCentimes: centimes });
      setProduct(null);
      setPrice('');
    });
  };

  return (
    <Section title={t('prices.marketTitle')}>
      <p className="muted small">{t('prices.marketHelp')}</p>
      <ErrorMessage error={error} />
      <Async state={prices}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty>{t('prices.none')}</Empty>
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>{t('products.name')}</th>
                    <th className="num">{t('prices.base')}</th>
                    <th className="num">{t('prices.market')}</th>
                    <th>{t('common.updated')}</th>
                    {manage && <th />}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link to={`/products/${p.productId}`}>{p.product.name}</Link>
                      </td>
                      <td className="num">
                        <Money c={p.product.basePriceCentimes} />
                      </td>
                      <td className="num">
                        <Money c={p.priceCentimes} strong />
                      </td>
                      <td>{fmtDate(p.updatedAt)}</td>
                      {manage && (
                        <td>
                          <button
                            type="button"
                            className="btn btn-small btn-danger-outline"
                            disabled={busy}
                            onClick={() => {
                              if (window.confirm(t('prices.confirmRemove', { name: p.product.name })))
                                void run(() => del(`/markets/${market.id}/prices/${p.productId}`));
                            }}
                          >
                            {t('prices.remove')}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )
        }
      </Async>
      {manage && market.isActive && (
        <form className="form" onSubmit={save}>
          <h3>{t('prices.set')}</h3>
          {product ? (
            <div className="picked">
              <span>
                <strong>{product.name}</strong> · {t('prices.base')}: <Money c={product.basePriceCentimes} />
              </span>
              <button type="button" className="btn btn-small" onClick={() => setProduct(null)}>
                {t('common.change')}
              </button>
            </div>
          ) : (
            <ProductPicker exclude={new Set()} onPick={setProduct} />
          )}
          <Field label={t('prices.marketPriceDA')} hint={priceError ? t('errors.invalidAmount') : undefined}>
            {(id) => <input id={id} inputMode="decimal" dir="ltr" value={price} onChange={(e) => setPrice(e.target.value)} required />}
          </Field>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy || !product}>
              {t('common.save')}
            </button>
          </div>
        </form>
      )}
    </Section>
  );
}

function DebtSection({ marketId }: { marketId: string }) {
  const { t } = useTranslation();
  const me = useMe();
  const debt = useAsync(
    (signal) => get<{ balanceCentimes: number; invoices: InvoiceBalance[] }>(`/markets/${marketId}/debt`, undefined, signal),
    [marketId],
  );
  return (
    <Section
      title={t('debts.marketTitle')}
      actions={
        <Link className="btn btn-small" to={`/markets/${marketId}/statement`}>
          {t('statement.title')}
        </Link>
      }
    >
      <Async state={debt}>
        {(d) =>
          d.invoices.length === 0 ? (
            <Empty>{t('debts.noneForMarket')}</Empty>
          ) : (
            <>
              <p>
                {t('debts.balance')}: <Money c={d.balanceCentimes} strong />
              </p>
              <TableWrap>
                <table>
                  <thead>
                    <tr>
                      <th>{t('orders.invoice')}</th>
                      <th>{t('orders.number')}</th>
                      <th>{t('orders.deliveredAt')}</th>
                      <th className="num">{t('orders.total')}</th>
                      <th className="num">{t('payments.paid')}</th>
                      <th className="num">{t('debts.balance')}</th>
                      {can(me.role, 'payments.create') && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {d.invoices.map((i) => (
                      <tr key={i.invoiceId}>
                        <td>
                          <Link to={`/orders/${i.orderId}/invoice`}>{i.invoiceNumber}</Link>
                        </td>
                        <td>
                          <Link to={`/orders/${i.orderId}`}>{i.orderNumber}</Link>
                        </td>
                        <td>{fmtDate(i.deliveredAt)}</td>
                        <td className="num">
                          <Money c={i.totalCentimes} />
                        </td>
                        <td className="num">
                          <Money c={i.paidCentimes} />
                        </td>
                        <td className="num">
                          <Money c={i.balanceCentimes} strong />
                        </td>
                        {can(me.role, 'payments.create') && (
                          <td>
                            <Link className="btn btn-small" to={`/payments/new?orderId=${i.orderId}`}>
                              {t('payments.record')}
                            </Link>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </>
          )
        }
      </Async>
    </Section>
  );
}

function RecentOrders({ marketId }: { marketId: string }) {
  const { t } = useTranslation();
  const orders = useAsync((signal) => get<Page<Order>>('/orders', { marketId, pageSize: 10 }, signal), [marketId]);
  return (
    <Section
      title={t('markets.recentOrders')}
      actions={
        <Link to={`/orders?marketId=${marketId}`} className="small">
          {t('common.seeAll')}
        </Link>
      }
    >
      <Async state={orders}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty />
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>{t('orders.number')}</th>
                    <th>{t('common.date')}</th>
                    <th>{t('orders.employee')}</th>
                    <th>{t('orders.status')}</th>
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
                      <td>{o.employee.displayName}</td>
                      <td>
                        <OrderStatusBadge status={o.status} />
                      </td>
                      <td className="num">
                        <Money c={o.totalCentimes} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )
        }
      </Async>
    </Section>
  );
}

function RecentVisits({ marketId }: { marketId: string }) {
  const { t } = useTranslation();
  const visits = useAsync((signal) => get<Page<Visit>>('/visits', { marketId, pageSize: 10 }, signal), [marketId]);
  return (
    <Section title={t('markets.recentVisits')}>
      <Async state={visits}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty />
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>{t('visits.checkInAt')}</th>
                    <th>{t('visits.employee')}</th>
                    <th>{t('visits.status')}</th>
                    <th>{t('visits.result')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((v) => (
                    <tr key={v.id}>
                      <td>{fmtDateTime(v.checkInAt)}</td>
                      <td>{v.employee.displayName}</td>
                      <td>
                        <VisitStatusBadge status={v.status} />
                      </td>
                      <td>{v.result ? t(`visitResult.${v.result}`) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )
        }
      </Async>
    </Section>
  );
}
