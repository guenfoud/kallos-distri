/**
 * Invoice print view. Renders the invoice SNAPSHOT stored by the server (company,
 * market, lines and totals as they were), never live product or market data.
 * Each print is counted server-side; prints after the first are marked COPY.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { fileUrl, get, post } from '../api';
import { useMe } from '../auth';
import { Async, ErrorMessage, Money, OrderStatusBadge } from '../components/ui';
import { fmtDate, fmtDateTime, fmtInt } from '../lib/format';
import { useAsync } from '../lib/hooks';
import { formatPercentBp } from '../lib/money';
import { can } from '../permissions';
import { EDITABLE_STATUSES, type InvoiceView } from '../types';

export default function InvoicePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const me = useMe();
  const state = useAsync((signal) => get<InvoiceView>(`/orders/${id}/invoice`, undefined, signal), [id]);
  const [printing, setPrinting] = useState(false);
  const [copyMark, setCopyMark] = useState<boolean | null>(null);
  const [error, setError] = useState<unknown>(null);

  const print = async (view: InvoiceView) => {
    setPrinting(true);
    setError(null);
    const isCopy = view.invoice.reprintCount > 0;
    try {
      const updated = await post<InvoiceView>(`/orders/${id}/invoice/print`);
      setCopyMark(isCopy);
      state.setData(updated);
      // Let React paint the COPY mark before the print dialog snapshots the page.
      requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    } catch (err) {
      setError(err);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Async state={state}>
      {(view) => {
        const s = view.invoice.snapshot;
        if (!s) return <ErrorMessage error={new Error('snapshot')} />;
        const provisional = EDITABLE_STATUSES.includes(view.order.status);
        const isCopy = copyMark ?? view.invoice.reprintCount > 0;
        const logo = fileUrl(s.company.logoPath);
        return (
          <>
            <div className="no-print row spread">
              <Link to={`/orders/${id}`} className="back">
                ← {view.order.orderNumber}
              </Link>
              <div className="row">
                <OrderStatusBadge status={view.order.status} />
                <span className="muted small">{t('invoice.printCount', { n: view.invoice.reprintCount })}</span>
                <button type="button" className="btn btn-primary" disabled={printing} onClick={() => void print(view)}>
                  {t('invoice.print')}
                </button>
              </div>
            </div>
            <ErrorMessage error={error} />
            {provisional && <div className="alert alert-warning no-print">{t('invoice.provisional')}</div>}

            <article className="invoice" aria-label={t('orders.invoice')}>
              <header className="invoice-head">
                <div>
                  {logo && <img src={logo} alt="" className="invoice-logo" />}
                  <h1>{s.company.name}</h1>
                  {s.company.address && <div>{s.company.address}</div>}
                  {s.company.phone && <div dir="ltr">{s.company.phone}</div>}
                </div>
                <div className="invoice-meta">
                  <h2>
                    {t('invoice.title')} {isCopy && <span className="copy-mark">{t('invoice.copy')}</span>}
                  </h2>
                  <div>
                    {t('invoice.number')}: <strong dir="ltr">{s.invoiceNumber}</strong>
                  </div>
                  <div>
                    {t('orders.number')}: <span dir="ltr">{s.orderNumber}</span>
                  </div>
                  <div>
                    {t('invoice.issued')}: {fmtDate(s.issuedAt)}
                  </div>
                </div>
              </header>

              <section className="invoice-parties">
                <div>
                  <h3>{t('invoice.billTo')}</h3>
                  <strong>{s.market.name}</strong>
                  {s.market.ownerName && <div>{s.market.ownerName}</div>}
                  {s.market.address && <div>{s.market.address}</div>}
                  {(s.market.municipality || s.market.wilaya) && <div>{[s.market.municipality, s.market.wilaya].filter(Boolean).join(', ')}</div>}
                  {s.market.phone && <div dir="ltr">{s.market.phone}</div>}
                </div>
                <div>
                  <h3>{t('invoice.salesRep')}</h3>
                  <div>{s.employee.displayName}</div>
                  <div>
                    {t('orders.paymentMethod')}: {t(`orderPayment.${s.paymentMethod}`)}
                  </div>
                  <div className="muted small">
                    {t('invoice.orderDate')}: {fmtDateTime(s.orderDate)}
                  </div>
                </div>
              </section>

              <table className="invoice-lines">
                <thead>
                  <tr>
                    <th>{t('products.name')}</th>
                    <th className="num">{t('orders.qty')}</th>
                    <th className="num">{t('orders.unitPrice')}</th>
                    <th className="num">{t('orders.lineTotal')}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.items.map((l) => (
                    <tr key={l.productId}>
                      <td>
                        {l.name}
                        {(l.brand || l.sizeWeight) && <div className="muted small">{[l.brand, l.sizeWeight].filter(Boolean).join(' · ')}</div>}
                      </td>
                      <td className="num">{fmtInt(l.qty)}</td>
                      <td className="num">
                        <Money c={l.unitPriceCentimes} />
                      </td>
                      <td className="num">
                        <Money c={l.lineTotalCentimes} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <dl className="totals invoice-totals">
                <dt>{t('orders.subtotal')}</dt>
                <dd>
                  <Money c={s.subtotalCentimes} />
                </dd>
                {s.discountType !== 'none' && (
                  <>
                    <dt>
                      {t('orders.discount')}
                      {s.discountType === 'percent' && (
                        <>
                          {' '}
                          (<bdi dir="ltr">{formatPercentBp(s.discountValue)}</bdi>)
                        </>
                      )}
                    </dt>
                    <dd>
                      <Money c={-s.discountCentimes} />
                    </dd>
                  </>
                )}
                <dt>
                  <strong>{t('orders.total')}</strong>
                </dt>
                <dd>
                  <Money c={s.totalCentimes} strong />
                </dd>
                {can(me.role, 'payments.read') && (
                  <>
                    <dt>{t('payments.paid')}</dt>
                    <dd>
                      <Money c={view.paidCentimes} />
                    </dd>
                    <dt>{t('debts.balance')}</dt>
                    <dd>
                      <Money c={view.balanceCentimes} strong />
                    </dd>
                  </>
                )}
              </dl>
              {s.notes && <p className="pre small">{s.notes}</p>}
              <footer className="invoice-foot muted small">
                {t('invoice.currencyNote')} · {s.invoiceNumber}
              </footer>
            </article>

            {view.payments.length > 0 && (
              <section className="card no-print">
                <h2>{t('nav.payments')}</h2>
                <ul className="link-list">
                  {view.payments.map((p) => (
                    <li key={p.id}>
                      {fmtDateTime(p.paidAt)} · <Money c={p.amountCentimes} /> · {t(`paymentMethod.${p.method}`)} · {p.user.displayName}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        );
      }}
    </Async>
  );
}
