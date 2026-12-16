import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { get, patch, post } from '../api';
import { useMe } from '../auth';
import { MarketPicker } from '../components/Pickers';
import { Async, Empty, ErrorMessage, Field, Loading, PageHeader, Pager, Section, SubmitBar, TableWrap, VisitStatusBadge } from '../components/ui';
import { fmtDateTime, fromLocalInput, toLocalInput } from '../lib/format';
import { useAsync, useClientUuid, useFilters } from '../lib/hooks';
import { can } from '../permissions';
import { VISIT_RESULTS, VISIT_STATUSES, type Market, type Page, type Visit, type VisitResult } from '../types';

const FILTERS = ['status', 'employeeId', 'from', 'to', 'marketId'] as const;

export default function VisitsPage() {
  const { t } = useTranslation();
  const me = useMe();
  const { values, page, set } = useFilters(FILTERS);
  const isEmployee = me.role === 'employee';
  const managers = can(me.role, 'visits.readAll');
  const active = useAsync((signal) => get<{ visit: Visit | null; visits: Visit[] }>('/visits/active', undefined, signal), []);
  const list = useAsync(
    (signal) => get<Page<Visit>>('/visits', { ...values, page, pageSize: 50 }, signal),
    [values.status, values.employeeId, values.from, values.to, values.marketId, page],
  );
  const employees = useAsync(
    (signal) =>
      managers ? get<{ items: { id: string; displayName: string }[] }>('/users/employees', undefined, signal) : Promise.resolve({ items: [] }),
    [managers],
  );
  const refresh = () => {
    active.reload();
    list.reload();
  };

  return (
    <>
      <PageHeader title={t('nav.visits')} />
      {isEmployee && (
        <Async state={active}>
          {(a) => (a.visit ? <OpenVisitCard visit={a.visit} onChanged={refresh} /> : <CheckInCard onChanged={refresh} />)}
        </Async>
      )}
      {managers && (
        <Section title={t('visits.openNow')}>
          <Async state={active}>
            {(a) =>
              a.visits.length === 0 ? (
                <Empty>{t('visits.noneOpen')}</Empty>
              ) : (
                <ul className="link-list">
                  {a.visits.map((v) => (
                    <li key={v.id}>
                      <strong>{v.employee.displayName}</strong> — <Link to={`/markets/${v.market.id}`}>{v.market.name}</Link>{' '}
                      <span className="muted small">{t('visits.since', { time: fmtDateTime(v.checkInAt) })}</span>
                    </li>
                  ))}
                </ul>
              )
            }
          </Async>
        </Section>
      )}

      <Section title={isEmployee ? t('visits.myVisits') : t('visits.all')}>
        <div className="filters">
          <select value={values.status} onChange={(e) => set({ status: e.target.value })} aria-label={t('visits.status')}>
            <option value="">{t('visits.anyStatus')}</option>
            {VISIT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`visitStatus.${s}`)}
              </option>
            ))}
          </select>
          {managers && (
            <select value={values.employeeId} onChange={(e) => set({ employeeId: e.target.value })} aria-label={t('visits.employee')}>
              <option value="">{t('visits.anyEmployee')}</option>
              {employees.data?.items.map((u) => (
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
        </div>
        <Async state={list}>
          {(data) =>
            data.items.length === 0 ? (
              <Empty />
            ) : (
              <>
                <TableWrap>
                  <table>
                    <thead>
                      <tr>
                        <th>{t('visits.market')}</th>
                        {!isEmployee && <th>{t('visits.employee')}</th>}
                        <th>{t('visits.checkInAt')}</th>
                        <th>{t('visits.checkOutAt')}</th>
                        <th>{t('visits.status')}</th>
                        <th>{t('visits.result')}</th>
                        {can(me.role, 'visits.edit') && <th />}
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((v) => (
                        <tr key={v.id}>
                          <td>
                            <Link to={`/markets/${v.market.id}`}>{v.market.name}</Link>
                          </td>
                          {!isEmployee && <td>{v.employee.displayName}</td>}
                          <td>{fmtDateTime(v.checkInAt)}</td>
                          <td>{fmtDateTime(v.checkOutAt)}</td>
                          <td>
                            <VisitStatusBadge status={v.status} />
                            {v.editedAt && <span className="muted small"> · {t('visits.edited')}</span>}
                          </td>
                          <td>
                            {v.result ? t(`visitResult.${v.result}`) : '—'}
                            {v.cancelReason && <div className="muted small">{v.cancelReason}</div>}
                            {v.notes && <div className="muted small pre">{v.notes}</div>}
                          </td>
                          {can(me.role, 'visits.edit') && (
                            <td>
                              <Link className="btn btn-small" to={`/visits/${v.id}/edit`}>
                                {t('common.edit')}
                              </Link>
                            </td>
                          )}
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

function CheckInCard({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation();
  const clientUuid = useClientUuid();
  const [market, setMarket] = useState<Market | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!market) return;
    setBusy(true);
    setError(null);
    try {
      await post('/visits/checkin', { marketId: market.id, clientUuid });
      onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={t('visits.checkin')}>
      <form className="form" onSubmit={submit}>
        <Field label={t('visits.market')} required>
          {(id) => <MarketPicker id={id} value={market} onChange={setMarket} />}
        </Field>
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={t('visits.checkin')} />
      </form>
    </Section>
  );
}

function OpenVisitCard({ visit, onChanged }: { visit: Visit; onChanged: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const cancel = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post(`/visits/${visit.id}/cancel`, { reason });
      onChanged();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={t('dashboard.currentVisit')}>
      <p>
        {t('dashboard.openVisitAt', { market: visit.market.name, time: fmtDateTime(visit.checkInAt) })}
      </p>
      <div className="row">
        <Link className="btn btn-primary" to={`/visits/${visit.id}/checkout`}>
          {t('visits.checkout')}
        </Link>
        <Link className="btn" to={`/orders/new?marketId=${visit.market.id}`}>
          {t('orders.new')}
        </Link>
        {!cancelling && (
          <button type="button" className="btn btn-danger-outline" onClick={() => setCancelling(true)}>
            {t('visits.cancel')}
          </button>
        )}
      </div>
      {cancelling && (
        <form className="form" onSubmit={cancel}>
          <Field label={t('visits.cancelReason')} required>
            {(id) => <input id={id} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required />}
          </Field>
          <div className="form-actions">
            <button type="submit" className="btn btn-danger" disabled={busy || !reason.trim()}>
              {t('visits.confirmCancel')}
            </button>
            <button type="button" className="btn" onClick={() => setCancelling(false)}>
              {t('common.back')}
            </button>
          </div>
        </form>
      )}
      <ErrorMessage error={error} />
    </Section>
  );
}

/** /visits/:id/checkout — result + notes. */
export function VisitCheckout() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const visit = useAsync((signal) => get<Visit>(`/visits/${id}`, undefined, signal), [id]);
  const [result, setResult] = useState<VisitResult | ''>('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post(`/visits/${id}/checkout`, { result: result || undefined, notes });
      navigate('/visits');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader
        title={t('visits.checkout')}
        back={
          <Link to="/visits" className="back">
            ← {t('nav.visits')}
          </Link>
        }
      />
      <Async state={visit}>
        {(v) => (
          <form className="card form" onSubmit={submit}>
            <p>{t('dashboard.openVisitAt', { market: v.market.name, time: fmtDateTime(v.checkInAt) })}</p>
            {v.status !== 'open' && <div className="alert alert-warning">{t('errors.VISIT_NOT_OPEN')}</div>}
            <Field label={t('visits.result')}>
              {(fid) => (
                <select id={fid} value={result} onChange={(e) => setResult(e.target.value as VisitResult | '')}>
                  <option value="">—</option>
                  {VISIT_RESULTS.map((r) => (
                    <option key={r} value={r}>
                      {t(`visitResult.${r}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t('visits.notes')}>
              {(fid) => <textarea id={fid} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} rows={4} />}
            </Field>
            <ErrorMessage error={error} />
            <SubmitBar busy={busy} label={t('visits.checkout')} />
          </form>
        )}
      </Async>
    </>
  );
}

/** /visits/:id/edit — CEO / superviser correction (audited: editedBy / editedAt). */
export function VisitEdit() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const visit = useAsync((signal) => get<Visit>(`/visits/${id}`, undefined, signal), [id]);
  const [form, setForm] = useState<{ checkInAt: string; checkOutAt: string; result: string; notes: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState(false);

  useEffect(() => {
    if (visit.data)
      setForm({
        checkInAt: toLocalInput(visit.data.checkInAt),
        checkOutAt: toLocalInput(visit.data.checkOutAt),
        result: visit.data.result ?? '',
        notes: visit.data.notes ?? '',
      });
  }, [visit.data]);

  if (visit.error) return <ErrorMessage error={visit.error} />;
  if (!visit.data || !form) return <Loading />;
  const v = visit.data;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const checkInAt = fromLocalInput(form.checkInAt);
    const checkOutAt = form.checkOutAt ? fromLocalInput(form.checkOutAt) : null;
    if (!checkInAt || (form.checkOutAt && !checkOutAt)) {
      setLocalError(true);
      return;
    }
    setLocalError(false);
    setBusy(true);
    setError(null);
    try {
      await patch(`/visits/${id}`, {
        checkInAt,
        checkOutAt,
        result: form.result || null,
        notes: form.notes,
      });
      navigate('/visits');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('visits.editTitle')}
        back={
          <Link to="/visits" className="back">
            ← {t('nav.visits')}
          </Link>
        }
      />
      <form className="card form" onSubmit={submit}>
        <p>
          <strong>{v.employee.displayName}</strong> — {v.market.name} · <VisitStatusBadge status={v.status} />
        </p>
        {v.editedAt && (
          <p className="muted small">{t('visits.lastEdited', { name: v.editedBy?.displayName ?? '—', date: fmtDateTime(v.editedAt) })}</p>
        )}
        <div className="grid-2">
          <Field label={t('visits.checkInAt')} required>
            {(fid) => (
              <input id={fid} type="datetime-local" value={form.checkInAt} onChange={(e) => setForm({ ...form, checkInAt: e.target.value })} required />
            )}
          </Field>
          <Field label={t('visits.checkOutAt')}>
            {(fid) => (
              <input id={fid} type="datetime-local" value={form.checkOutAt} onChange={(e) => setForm({ ...form, checkOutAt: e.target.value })} />
            )}
          </Field>
        </div>
        <p className="muted small">{t('visits.timesInCompanyZone')}</p>
        <Field label={t('visits.result')}>
          {(fid) => (
            <select id={fid} value={form.result} onChange={(e) => setForm({ ...form, result: e.target.value })}>
              <option value="">—</option>
              {VISIT_RESULTS.map((r) => (
                <option key={r} value={r}>
                  {t(`visitResult.${r}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('visits.notes')}>
          {(fid) => <textarea id={fid} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={2000} rows={4} />}
        </Field>
        {localError && (
          <div className="alert alert-error" role="alert">
            {t('errors.INVALID_VISIT_TIMES')}
          </div>
        )}
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={t('common.save')} />
      </form>
    </>
  );
}
