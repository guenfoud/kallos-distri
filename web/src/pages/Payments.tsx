import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { get, patch, post } from '../api';
import { useMe } from '../auth';
import { Async, Empty, ErrorMessage, Field, Loading, Money, PageHeader, Pager, Section, SubmitBar, TableWrap } from '../components/ui';
import { daysSince, fmtDateTime, fmtInt, todayKey } from '../lib/format';
import { useAsync, useClientUuid, useDebounced, useFilters } from '../lib/hooks';
import { centimesToInput, formatDZD, parseDA } from '../lib/money';
import { can } from '../permissions';
import {
  PAYMENT_METHODS,
  type DebtRow,
  type InvoiceView,
  type Order,
  type Page,
  type Payment,
  type PaymentAuditRow,
  type PaymentMethod,
} from '../types';

const FILTERS = ['method', 'from', 'to', 'userId'] as const;
/** A debt whose oldest unpaid delivery is at least this many days old is shown in red. */
const OLD_DEBT_DAYS = 60;

export default function PaymentsList() {
  const { t } = useTranslation();
  const me = useMe();
  const { values, page, set } = useFilters(FILTERS);
  const state = useAsync(
    (signal) => get<Page<Payment> & { totalAmountCentimes: number }>('/payments', { ...values, page, pageSize: 50 }, signal),
    [values.method, values.from, values.to, values.userId, page],
  );
  const today = todayKey();
  return (
    <>
      <PageHeader
        title={t('nav.payments')}
        actions={
          can(me.role, 'payments.create') && (
            <Link className="btn btn-primary" to="/payments/new">
              {t('payments.record')}
            </Link>
          )
        }
      />
      <div className="filters">
        <select value={values.method} onChange={(e) => set({ method: e.target.value })} aria-label={t('payments.method')}>
          <option value="">{t('payments.anyMethod')}</option>
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {t(`paymentMethod.${m}`)}
            </option>
          ))}
        </select>
        <label className="inline">
          {t('common.from')} <input type="date" value={values.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="inline">
          {t('common.to')} <input type="date" value={values.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
        <button type="button" className="btn btn-small" onClick={() => set({ from: today, to: today })}>
          {t('common.today')}
        </button>
      </div>
      <Async state={state}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty />
          ) : (
            <>
              <p>
                {t('payments.sum')}: <Money c={data.totalAmountCentimes} strong />
              </p>
              <TableWrap>
                <table>
                  <thead>
                    <tr>
                      <th>{t('common.date')}</th>
                      <th>{t('orders.invoice')}</th>
                      <th>{t('orders.market')}</th>
                      <th>{t('payments.method')}</th>
                      <th>{t('payments.recordedBy')}</th>
                      <th className="num">{t('payments.amount')}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((p) => (
                      <tr key={p.id}>
                        <td>{fmtDateTime(p.paidAt)}</td>
                        <td>
                          <Link to={`/orders/${p.invoice.order.id}/invoice`}>{p.invoice.invoiceNumber}</Link>
                        </td>
                        <td>
                          <Link to={`/markets/${p.invoice.order.market.id}`}>{p.invoice.order.market.name}</Link>
                        </td>
                        <td>{t(`paymentMethod.${p.method}`)}</td>
                        <td>{p.user.displayName}</td>
                        <td className="num">
                          <Money c={p.amountCentimes} />
                        </td>
                        <td className="row nowrap">
                          <Link className="btn btn-small" to={`/payments/${p.id}/edit`}>
                            {p.userId === me.id ? t('payments.correct') : t('payments.view')}
                          </Link>
                          <Link className="btn btn-small" to={`/payments/${p.id}/receipt`}>
                            {t('receipt.open')}
                          </Link>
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

/** /payments/new?orderId= — records a payment against the order's invoice. */
export function PaymentForm() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const orderId = params.get('orderId');
  const clientUuid = useClientUuid();
  const invoice = useAsync(
    (signal) => (orderId ? get<InvoiceView>(`/orders/${orderId}/invoice`, undefined, signal) : Promise.resolve(null)),
    [orderId],
  );
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    if (invoice.data && invoice.data.balanceCentimes > 0) setAmount(centimesToInput(invoice.data.balanceCentimes));
  }, [invoice.data]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const c = parseDA(amount);
    setInvalid(!c);
    if (!c || !invoice.data) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post<{ payment: Payment; created: boolean }>('/payments', {
        invoiceId: invoice.data.invoice.id,
        amountCentimes: c,
        method,
        note,
        clientUuid,
      });
      // Straight to the receipt: it is what the shop gets for the money handed over.
      navigate(`/payments/${res.payment.id}/receipt`, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('payments.record')}
        back={
          <Link to={orderId ? `/orders/${orderId}` : '/payments'} className="back">
            ← {t('common.back')}
          </Link>
        }
      />
      {!orderId ? (
        <InvoiceFinder onPick={(id) => setParams({ orderId: id })} />
      ) : (
        <Async state={invoice}>
          {(view) =>
            view && (
              <form className="card form" onSubmit={submit}>
                <dl className="details">
                  <dt>{t('orders.invoice')}</dt>
                  <dd>{view.invoice.invoiceNumber}</dd>
                  <dt>{t('orders.market')}</dt>
                  <dd>{view.invoice.snapshot?.market.name ?? '—'}</dd>
                  <dt>{t('orders.total')}</dt>
                  <dd>
                    <Money c={view.order.totalCentimes} />
                  </dd>
                  <dt>{t('payments.paid')}</dt>
                  <dd>
                    <Money c={view.paidCentimes} />
                  </dd>
                  <dt>{t('debts.balance')}</dt>
                  <dd>
                    <Money c={view.balanceCentimes} strong />
                  </dd>
                </dl>
                {view.balanceCentimes <= 0 && <div className="alert alert-info">{t('errors.INVOICE_ALREADY_PAID')}</div>}
                {!['approved', 'prepared', 'delivered'].includes(view.order.status) && (
                  <div className="alert alert-warning">{t('errors.ORDER_NOT_PAYABLE')}</div>
                )}
                <div className="grid-2">
                  <Field label={t('payments.amountDA')} required hint={invalid ? t('errors.invalidAmount') : t('payments.maxIs', { max: formatDZD(Math.max(0, view.balanceCentimes)) })}>
                    {(id) => <input id={id} inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} required />}
                  </Field>
                  <Field label={t('payments.method')} required>
                    {(id) => (
                      <select id={id} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {t(`paymentMethod.${m}`)}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                </div>
                <Field label={t('payments.note')}>
                  {(id) => <input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}
                </Field>
                <ErrorMessage error={error} />
                <SubmitBar busy={busy} label={t('payments.save')} />
              </form>
            )
          }
        </Async>
      )}
    </>
  );
}

/** Choose the order (by number or market) whose invoice is being paid. */
function InvoiceFinder({ onPick }: { onPick: (orderId: string) => void }) {
  const { t } = useTranslation();
  const me = useMe();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim());
  const debts = useAsync(
    (signal) => (can(me.role, 'debts.read') ? get<{ items: DebtRow[] }>('/debts', undefined, signal) : Promise.resolve({ items: [] })),
    [],
  );
  const orders = useAsync(
    (signal) =>
      dq.length >= 2 ? get<Page<Order>>('/orders', { search: dq, status: 'approved,prepared,delivered', pageSize: 20 }, signal) : Promise.resolve(null),
    [dq],
  );
  return (
    <Section title={t('payments.findInvoice')}>
      <Field label={t('orders.number')}>
        {(id) => <input id={id} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ORD-…" dir="ltr" />}
      </Field>
      <Async state={orders}>
        {(data) =>
          data && (
            <ul className="picker-results">
              {data.items.map((o) => (
                <li key={o.id}>
                  <button type="button" onClick={() => onPick(o.id)}>
                    <span>
                      <strong>{o.orderNumber}</strong> · {o.market.name}
                    </span>
                    <Money c={o.totalCentimes} />
                  </button>
                </li>
              ))}
              {data.items.length === 0 && <li className="muted">{t('common.noResults')}</li>}
            </ul>
          )
        }
      </Async>
      {debts.data && debts.data.items.length > 0 && (
        <>
          <h3>{t('payments.marketsWithDebt')}</h3>
          <ul className="link-list">
            {debts.data.items.slice(0, 20).map((d) => (
              <li key={d.marketId}>
                <Link to={`/markets/${d.marketId}`}>{d.marketName}</Link> · <Money c={d.balanceCentimes} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

/** /payments/:id/edit — same-day correction by the person who recorded it; audited. */
export function PaymentEdit() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const payment = useAsync((signal) => get<Payment>(`/payments/${id}`, undefined, signal), [id]);
  const audit = useAsync((signal) => get<{ items: PaymentAuditRow[] }>(`/payments/${id}/audit`, undefined, signal), [id]);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    const p = payment.data;
    if (!p) return;
    setAmount(centimesToInput(p.amountCentimes));
    setMethod(p.method);
    setNote(p.note ?? '');
  }, [payment.data]);

  if (payment.error) return <ErrorMessage error={payment.error} />;
  if (!payment.data) return <Loading />;
  const p = payment.data;
  const mine = p.userId === me.id;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const c = parseDA(amount);
    setInvalid(!c);
    if (!c) return;
    setBusy(true);
    setError(null);
    try {
      await patch(`/payments/${p.id}`, { amountCentimes: c, method, note });
      navigate('/payments');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('payments.detailTitle')}
        back={
          <Link to="/payments" className="back">
            ← {t('nav.payments')}
          </Link>
        }
        actions={
          <Link className="btn" to={`/payments/${p.id}/receipt`}>
            {t('receipt.open')}
          </Link>
        }
      />
      <Section title={t('payments.details')}>
        <dl className="details">
          <dt>{t('orders.invoice')}</dt>
          <dd>
            <Link to={`/orders/${p.invoice.order.id}/invoice`}>{p.invoice.invoiceNumber}</Link>
          </dd>
          <dt>{t('orders.market')}</dt>
          <dd>{p.invoice.order.market.name}</dd>
          <dt>{t('common.date')}</dt>
          <dd>{fmtDateTime(p.paidAt)}</dd>
          <dt>{t('payments.recordedBy')}</dt>
          <dd>{p.user.displayName}</dd>
          <dt>{t('payments.amount')}</dt>
          <dd>
            <Money c={p.amountCentimes} strong />
          </dd>
          <dt>{t('payments.method')}</dt>
          <dd>{t(`paymentMethod.${p.method}`)}</dd>
          {p.note && (
            <>
              <dt>{t('payments.note')}</dt>
              <dd>{p.note}</dd>
            </>
          )}
        </dl>
      </Section>
      {mine && (
        <Section title={t('payments.correct')}>
          <p className="muted small">{t('payments.correctionRule')}</p>
          <form className="form" onSubmit={submit}>
            <div className="grid-2">
              <Field label={t('payments.amountDA')} required hint={invalid ? t('errors.invalidAmount') : undefined}>
                {(fid) => <input id={fid} inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} required />}
              </Field>
              <Field label={t('payments.method')}>
                {(fid) => (
                  <select id={fid} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(`paymentMethod.${m}`)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <Field label={t('payments.note')}>{(fid) => <input id={fid} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}</Field>
            <ErrorMessage error={error} />
            <SubmitBar busy={busy} label={t('payments.saveCorrection')} />
          </form>
        </Section>
      )}
      <Section title={t('payments.audit')}>
        <Async state={audit}>
          {(data) => (
            <ol className="timeline">
              {data.items.map((a) => {
                const before = a.before ? (JSON.parse(a.before) as { amountCentimes?: number; method?: string }) : null;
                const after = a.after ? (JSON.parse(a.after) as { amountCentimes?: number; method?: string }) : null;
                return (
                  <li key={a.id}>
                    <span className="muted small">{fmtDateTime(a.createdAt)}</span> — <strong>{t(`payments.auditAction.${a.action}`)}</strong> ·{' '}
                    {a.actor.displayName}
                    <div className="small">
                      {before && (
                        <>
                          <Money c={before.amountCentimes ?? 0} /> ({before.method ? t(`paymentMethod.${before.method}`) : '—'}) →{' '}
                        </>
                      )}
                      {after && (
                        <>
                          <Money c={after.amountCentimes ?? 0} /> ({after.method ? t(`paymentMethod.${after.method}`) : '—'})
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Async>
      </Section>
    </>
  );
}

export function DebtsPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim());
  const state = useAsync(
    (signal) => get<{ items: DebtRow[]; totalBalanceCentimes: number }>('/debts', { search: dq }, signal),
    [dq],
  );
  return (
    <>
      <PageHeader title={t('nav.debts')} />
      <p className="muted small">{t('debts.rule')}</p>
      <div className="filters">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('markets.searchPlaceholder')} aria-label={t('common.search')} />
      </div>
      <Async state={state}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty>{t('debts.none')}</Empty>
          ) : (
            <>
              <p>
                {t('debts.total')}: <Money c={data.totalBalanceCentimes} strong />
              </p>
              <TableWrap>
                <table>
                  <thead>
                    <tr>
                      <th>{t('orders.market')}</th>
                      <th className="num">{t('debts.invoices')}</th>
                      <th className="num">{t('orders.total')}</th>
                      <th className="num">{t('payments.paid')}</th>
                      <th className="num">{t('debts.balance')}</th>
                      <th>{t('debts.oldest')}</th>
                      <th className="num">{t('debts.ageDays')}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((d) => {
                      const age = daysSince(d.oldestDeliveredAt);
                      return (
                      <tr key={d.marketId}>
                        <td>
                          <Link to={`/markets/${d.marketId}`}>{d.marketName}</Link>
                        </td>
                        <td className="num">{d.invoiceCount}</td>
                        <td className="num">
                          <Money c={d.totalCentimes} />
                        </td>
                        <td className="num">
                          <Money c={d.paidCentimes} />
                        </td>
                        <td className="num">
                          <Money c={d.balanceCentimes} strong />
                        </td>
                        <td>{fmtDateTime(d.oldestDeliveredAt)}</td>
                        <td className={`num${age !== null && age >= OLD_DEBT_DAYS ? ' text-danger' : ''}`}>{fmtInt(age)}</td>
                        <td>
                          <Link className="btn btn-small" to={`/markets/${d.marketId}/statement`}>
                            {t('statement.title')}
                          </Link>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrap>
            </>
          )
        }
      </Async>
    </>
  );
}
