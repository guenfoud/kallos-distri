/**
 * Printable documents added on top of the spec (see DECISIONS.md):
 *  - /markets/:id/statement — account statement (relevé de compte) of one market
 *  - /payments/:id/receipt  — receipt handed to the shop for one payment
 * The server computes both, with the same scope rules as debts and payments; these
 * pages only lay them out. They reuse the invoice print styles.
 */
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { get } from '../api';
import { useMe } from '../auth';
import { Async, Money, OrderStatusBadge } from '../components/ui';
import { fmtDate, fmtDateTime, fmtDayKey, monthStartKey, todayKey } from '../lib/format';
import { useAsync, useFilters } from '../lib/hooks';
import { can } from '../permissions';
import type { MarketStatement, PaymentReceipt } from '../types';

type Party = Pick<MarketStatement['market'], 'name' | 'ownerName' | 'address' | 'municipality' | 'wilaya' | 'phone'>;

function CompanyBlock({ c }: { c: MarketStatement['company'] }) {
  return (
    <div>
      <h1>{c.name}</h1>
      {c.address && <div>{c.address}</div>}
      {c.phone && <div dir="ltr">{c.phone}</div>}
    </div>
  );
}

function PartyBlock({ title, m }: { title: string; m: Party }) {
  return (
    <div>
      <h3>{title}</h3>
      <strong>{m.name}</strong>
      {m.ownerName && <div>{m.ownerName}</div>}
      {m.address && <div>{m.address}</div>}
      {(m.municipality || m.wilaya) && <div>{[m.municipality, m.wilaya].filter(Boolean).join(', ')}</div>}
      {m.phone && <div dir="ltr">{m.phone}</div>}
    </div>
  );
}

const STATEMENT_FILTERS = ['from', 'to'] as const;

export function MarketStatementPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const me = useMe();
  const { values, set } = useFilters(STATEMENT_FILTERS);
  const state = useAsync(
    (signal) => get<MarketStatement>(`/markets/${id}/statement`, { from: values.from, to: values.to }, signal),
    [id, values.from, values.to],
  );

  return (
    <>
      <div className="no-print row spread">
        <Link to={`/markets/${id}`} className="back">
          ← {t('common.back')}
        </Link>
        <button type="button" className="btn btn-primary" onClick={() => window.print()} disabled={!state.data}>
          {t('invoice.print')}
        </button>
      </div>
      <div className="filters no-print">
        <label className="inline">
          {t('common.from')} <input type="date" value={values.from} max={values.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="inline">
          {t('common.to')} <input type="date" value={values.to} min={values.from || undefined} onChange={(e) => set({ to: e.target.value })} />
        </label>
        <button type="button" className="btn btn-small" onClick={() => set({ from: monthStartKey(), to: todayKey() })}>
          {t('statement.thisMonth')}
        </button>
        <button type="button" className="btn btn-small" onClick={() => set({ from: '', to: '' })}>
          {t('statement.allHistory')}
        </button>
      </div>
      {!can(me.role, 'debts.readAll') && <p className="muted small no-print">{t('statement.scopeNote')}</p>}

      <Async state={state}>
        {(s) => (
          <article className="invoice statement" aria-label={t('statement.title')}>
            <header className="invoice-head">
              <CompanyBlock c={s.company} />
              <div className="invoice-meta">
                <h2>{t('statement.title')}</h2>
                <div>
                  {t('statement.period')}: {s.period.from ? fmtDayKey(s.period.from) : t('statement.beginning')} –{' '}
                  {s.period.to ? fmtDayKey(s.period.to) : t('common.today')}
                </div>
                <div className="muted small">{t('statement.generated', { date: fmtDateTime(s.generatedAt) })}</div>
              </div>
            </header>
            <section className="invoice-parties">
              <PartyBlock title={t('orders.market')} m={s.market} />
            </section>

            <div className="table-wrap">
              <table className="invoice-lines">
                <thead>
                  <tr>
                    <th>{t('common.date')}</th>
                    <th>{t('statement.description')}</th>
                    <th className="num">{t('statement.debit')}</th>
                    <th className="num">{t('statement.credit')}</th>
                    <th className="num">{t('statement.runningBalance')}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{s.period.from ? fmtDayKey(s.period.from) : ''}</td>
                    <td>
                      <strong>{t('statement.opening')}</strong>
                    </td>
                    <td />
                    <td />
                    <td className="num">
                      <Money c={s.openingBalanceCentimes} />
                    </td>
                  </tr>
                  {s.lines.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="muted">
                        {t('statement.noLines')}
                      </td>
                    </tr>
                  ) : (
                    s.lines.map((l) => (
                      <tr key={l.paymentId ?? `invoice-${l.orderId}`}>
                        <td>{fmtDate(l.date)}</td>
                        <td>
                          {l.kind === 'invoice'
                            ? t('statement.invoiceLine', { invoice: l.invoiceNumber, order: l.orderNumber })
                            : t('statement.paymentLine', { method: t(`paymentMethod.${l.method}`), invoice: l.invoiceNumber })}
                          {l.recordedBy && <div className="muted small">{l.recordedBy}</div>}
                        </td>
                        <td className="num">{l.debitCentimes > 0 && <Money c={l.debitCentimes} />}</td>
                        <td className="num">{l.creditCentimes > 0 && <Money c={l.creditCentimes} />}</td>
                        <td className="num">
                          <Money c={l.balanceCentimes} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td />
                    <td>{t('statement.totals')}</td>
                    <td className="num">
                      <Money c={s.totalDebitCentimes} />
                    </td>
                    <td className="num">
                      <Money c={s.totalCreditCentimes} />
                    </td>
                    <td />
                  </tr>
                  <tr>
                    <td />
                    <td>
                      <strong>{t('statement.closing')}</strong>
                    </td>
                    <td />
                    <td />
                    <td className="num">
                      <Money c={s.closingBalanceCentimes} strong />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {s.advances.length > 0 && (
              <section className="statement-advances">
                <h3>{t('statement.advances')}</h3>
                <p className="muted small">{t('statement.advancesNote')}</p>
                <div className="table-wrap">
                  <table className="invoice-lines">
                    <thead>
                      <tr>
                        <th>{t('orders.invoice')}</th>
                        <th>{t('orders.number')}</th>
                        <th />
                        <th className="num">{t('orders.total')}</th>
                        <th className="num">{t('payments.paid')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.advances.map((a) => (
                        <tr key={a.orderId}>
                          <td dir="ltr">{a.invoiceNumber}</td>
                          <td dir="ltr">{a.orderNumber}</td>
                          <td>
                            <OrderStatusBadge status={a.status} />
                          </td>
                          <td className="num">
                            <Money c={a.totalCentimes} />
                          </td>
                          <td className="num">
                            <Money c={a.paidCentimes} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colSpan={4}>{t('orders.total')}</td>
                        <td className="num">
                          <Money c={s.advancesTotalCentimes} strong />
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>
            )}
            <footer className="invoice-foot muted small">
              {t('statement.rule')} {t('invoice.currencyNote')}
            </footer>
          </article>
        )}
      </Async>
    </>
  );
}

/** Short, stable reference printed on a receipt (payments have no number of their own). */
export function receiptRef(paymentId: string) {
  return `PAY-${paymentId.slice(0, 8).toUpperCase()}`;
}

export function PaymentReceiptPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const state = useAsync((signal) => get<PaymentReceipt>(`/payments/${id}/receipt`, undefined, signal), [id]);
  return (
    <Async state={state}>
      {(r) => (
        <>
          <div className="no-print row spread">
            <Link to={`/orders/${r.order.id}`} className="back">
              ← {r.order.orderNumber}
            </Link>
            <div className="row">
              <Link className="btn" to={`/payments/${r.payment.id}/edit`}>
                {t('payments.detailTitle')}
              </Link>
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                {t('invoice.print')}
              </button>
            </div>
          </div>

          <article className="invoice receipt" aria-label={t('receipt.title')}>
            <header className="invoice-head">
              <CompanyBlock c={r.company} />
              <div className="invoice-meta">
                <h2>{t('receipt.title')}</h2>
                <div>
                  {t('receipt.reference')}: <strong dir="ltr">{receiptRef(r.payment.id)}</strong>
                </div>
                <div>
                  {t('common.date')}: {fmtDateTime(r.payment.paidAt)}
                </div>
              </div>
            </header>
            <section className="invoice-parties">
              <PartyBlock title={t('receipt.receivedFrom')} m={r.market} />
              <div>
                <h3>{t('orders.invoice')}</h3>
                <div dir="ltr">{r.invoice.invoiceNumber}</div>
                <div>
                  {t('orders.number')}: <span dir="ltr">{r.order.orderNumber}</span>
                </div>
                <div>
                  {t('invoice.issued')}: {fmtDate(r.invoice.issuedAt)}
                </div>
              </div>
            </section>

            <dl className="totals invoice-totals">
              <dt>{t('receipt.invoiceTotal')}</dt>
              <dd>
                <Money c={r.order.totalCentimes} />
              </dd>
              <dt>{t('receipt.balanceBefore')}</dt>
              <dd>
                <Money c={r.balanceBeforeCentimes} />
              </dd>
              <dt>
                <strong>{t('receipt.amountReceived')}</strong>
              </dt>
              <dd>
                <Money c={r.payment.amountCentimes} strong />
              </dd>
              <dt>{t('payments.method')}</dt>
              <dd>{t(`paymentMethod.${r.payment.method}`)}</dd>
              <dt>{t('receipt.balanceAfter')}</dt>
              <dd>
                <Money c={r.balanceAfterCentimes} strong />
              </dd>
            </dl>
            {r.payment.note && <p className="pre small">{r.payment.note}</p>}
            {r.order.status !== 'delivered' && <p className="small">{t('receipt.advance')}</p>}
            {r.corrected && <p className="small">{t('receipt.corrected')}</p>}

            <section className="invoice-parties receipt-signatures">
              <div>
                <h3>{t('receipt.collector')}</h3>
                <div>{r.payment.recordedBy.displayName}</div>
              </div>
              <div>
                <h3>{t('receipt.signature')}</h3>
                <div className="signature-box" />
              </div>
            </section>
            <footer className="invoice-foot muted small">
              {t('invoice.currencyNote')} · {receiptRef(r.payment.id)}
            </footer>
          </article>
        </>
      )}
    </Async>
  );
}
