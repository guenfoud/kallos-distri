import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { get } from '../api';
import { Thumb } from '../components/Pickers';
import { Async, Badge, Empty, OrderStatusBadge, PageHeader, Pager, Section, TableWrap } from '../components/ui';
import { fmtDateTime } from '../lib/format';
import { useAsync, useFilters } from '../lib/hooks';
import type { AuditEvent, EmployeeLocation, Page, SearchResults } from '../types';

// ── activity feed ───────────────────────────────────────────────────────────

// Entity types written by the server's audit() calls. Supervisers only receive
// user / market / market_note / visit events (server-side filter).
const ENTITY_TYPES = [
  'market',
  'market_note',
  'market_price',
  'visit',
  'product',
  'product_batch',
  'category',
  'order',
  'invoice',
  'payment',
  'stock_movement',
  'user',
  'company_settings',
];

function entityLink(e: AuditEvent): string | null {
  switch (e.entityType) {
    case 'market':
      return `/markets/${e.entityId}`;
    case 'order':
      return `/orders/${e.entityId}`;
    case 'product':
      return `/products/${e.entityId}`;
    case 'user':
      return `/users/${e.entityId}`;
    case 'payment':
      return `/payments/${e.entityId}/edit`;
    default:
      return null;
  }
}

export function ActivityPage() {
  const { t } = useTranslation();
  const { values, page, set } = useFilters(['entityType', 'from', 'to'] as const);
  const state = useAsync(
    (signal) => get<Page<AuditEvent>>('/activity', { ...values, page, pageSize: 50 }, signal),
    [values.entityType, values.from, values.to, page],
  );
  return (
    <>
      <PageHeader title={t('nav.activity')} />
      <div className="filters">
        <select value={values.entityType} onChange={(e) => set({ entityType: e.target.value })} aria-label={t('activity.entity')}>
          <option value="">{t('activity.anyEntity')}</option>
          {ENTITY_TYPES.map((x) => (
            <option key={x} value={x}>
              {t(`activity.entities.${x}`)}
            </option>
          ))}
        </select>
        <label className="inline">
          {t('common.from')} <input type="date" value={values.from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label className="inline">
          {t('common.to')} <input type="date" value={values.to} onChange={(e) => set({ to: e.target.value })} />
        </label>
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
                      <th>{t('common.date')}</th>
                      <th>{t('common.by')}</th>
                      <th>{t('activity.entity')}</th>
                      <th>{t('activity.action')}</th>
                      <th>{t('activity.changes')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((e) => {
                      const link = entityLink(e);
                      return (
                        <tr key={e.id}>
                          <td>{fmtDateTime(e.createdAt)}</td>
                          <td>{e.actor?.displayName ?? t('activity.system')}</td>
                          <td>
                            {t(`activity.entities.${e.entityType}`, { defaultValue: e.entityType })}{' '}
                            {link ? (
                              <Link to={link} className="small">
                                {t('common.open')}
                              </Link>
                            ) : null}
                          </td>
                          <td>
                            <code>{e.action}</code>
                          </td>
                          <td>
                            {(e.before !== null || e.after !== null) && (
                              <details>
                                <summary>{t('activity.show')}</summary>
                                <pre className="json" dir="ltr">
                                  {JSON.stringify({ before: e.before, after: e.after }, null, 2)}
                                </pre>
                              </details>
                            )}
                          </td>
                        </tr>
                      );
                    })}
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

// ── global search ───────────────────────────────────────────────────────────

export function SearchPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const state = useAsync(
    (signal) => (q.length >= 2 ? get<SearchResults>('/search', { q }, signal) : Promise.resolve(null)),
    [q],
  );
  return (
    <>
      <PageHeader title={q ? t('search.resultsFor', { q }) : t('nav.search')} />
      {q.length < 2 ? (
        <p className="muted">{t('search.hint')}</p>
      ) : (
        <Async state={state}>
          {(r) =>
            r &&
            (r.markets.length + r.products.length + r.orders.length + r.users.length === 0 ? (
              <Empty>{t('common.noResults')}</Empty>
            ) : (
              <>
                {r.markets.length > 0 && (
                  <Section title={t('nav.markets')}>
                    <ul className="link-list">
                      {r.markets.map((m) => (
                        <li key={m.id}>
                          <Link to={`/markets/${m.id}`}>{m.name}</Link>{' '}
                          <span className="muted small">{[m.municipality, m.wilaya].filter(Boolean).join(', ')}</span>
                          {!m.isActive && (
                            <>
                              {' '}
                              <Badge>{t('markets.archived')}</Badge>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}
                {r.products.length > 0 && (
                  <Section title={t('nav.products')}>
                    <ul className="link-list">
                      {r.products.map((p) => (
                        <li key={p.id} className="row">
                          <Thumb path={p.imagePath} alt="" />
                          <Link to={`/products/${p.id}`}>{p.name}</Link>
                          {p.brand && <span className="muted small">{p.brand}</span>}
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}
                {r.orders.length > 0 && (
                  <Section title={t('nav.orders')}>
                    <ul className="link-list">
                      {r.orders.map((o) => (
                        <li key={o.id}>
                          <Link to={`/orders/${o.id}`}>{o.orderNumber}</Link> · {o.market.name} · <OrderStatusBadge status={o.status} />{' '}
                          <span className="muted small">{fmtDateTime(o.createdAt)}</span>
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}
                {r.users.length > 0 && (
                  <Section title={t('nav.users')}>
                    <ul className="link-list">
                      {r.users.map((u) => (
                        <li key={u.id}>
                          <Link to={`/users/${u.id}`}>{u.displayName}</Link> <span className="muted small">@{u.username}</span> ·{' '}
                          {t(`roles.${u.role}`)}
                          {!u.isActive && (
                            <>
                              {' '}
                              <Badge>{t('users.inactive')}</Badge>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}
              </>
            ))
          }
        </Async>
      )}
    </>
  );
}

// ── live locations (managers) ───────────────────────────────────────────────

export function LocationsPage() {
  const { t } = useTranslation();
  const state = useAsync((signal) => get<{ items: EmployeeLocation[] }>('/locations', undefined, signal), []);
  const { reload } = state;
  useEffect(() => {
    const id = setInterval(reload, 30_000);
    return () => clearInterval(id);
  }, [reload]);
  return (
    <>
      <PageHeader
        title={t('nav.locations')}
        actions={
          <button type="button" className="btn" onClick={reload}>
            {t('common.refresh')}
          </button>
        }
      />
      <p className="muted small">{t('locations.note')}</p>
      <Async state={state}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty>{t('locations.none')}</Empty>
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>{t('visits.employee')}</th>
                    <th>{t('locations.status')}</th>
                    <th>{t('locations.position')}</th>
                    <th>{t('locations.accuracy')}</th>
                    <th>{t('locations.updated')}</th>
                    <th>{t('locations.since')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((l) => (
                    <tr key={l.id}>
                      <td>{l.user?.displayName ?? '—'}</td>
                      <td>
                        {l.stale ? (
                          <Badge tone="warn">{t('locations.stale')}</Badge>
                        ) : l.status === 'live' ? (
                          <Badge tone="ok">{t('locations.live')}</Badge>
                        ) : (
                          <Badge>{t('locations.unavailable')}</Badge>
                        )}
                      </td>
                      <td>
                        {l.lat != null && l.lng != null ? (
                          <a
                            href={`https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lng}#map=16/${l.lat}/${l.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            dir="ltr"
                          >
                            {l.lat.toFixed(5)}, {l.lng.toFixed(5)}
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{l.accuracy != null ? `±${Math.round(l.accuracy)} m` : '—'}</td>
                      <td>{fmtDateTime(l.updatedAt)}</td>
                      <td>{fmtDateTime(l.startedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )
        }
      </Async>
    </>
  );
}

export function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="card narrow">
      <h1>{t('errors.notFoundTitle')}</h1>
      <p>{t('errors.NOT_FOUND')}</p>
      <Link className="btn" to="/">
        {t('nav.dashboard')}
      </Link>
    </div>
  );
}
