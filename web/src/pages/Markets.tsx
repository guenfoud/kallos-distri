import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { get } from '../api';
import { useMe } from '../auth';
import { Async, Badge, Empty, PageHeader, Pager, TableWrap } from '../components/ui';
import { useAsync, useDebounced, useFilters } from '../lib/hooks';
import { can } from '../permissions';
import type { Market, Page } from '../types';

const FILTERS = ['search', 'wilaya', 'municipality', 'responsibleEmployeeId', 'assignedToMe', 'archived'] as const;

export default function MarketsList() {
  const { t } = useTranslation();
  const me = useMe();
  const { values, page, set } = useFilters(FILTERS);
  const [search, setSearch] = useState(values.search);
  const debounced = useDebounced(search);
  useEffect(() => {
    if (debounced !== values.search) set({ search: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const managers = can(me.role, 'markets.readArchived');
  const employees = useAsync(
    (signal) =>
      managers ? get<{ items: { id: string; displayName: string }[] }>('/users/employees', undefined, signal) : Promise.resolve({ items: [] }),
    [managers],
  );
  const state = useAsync(
    (signal) =>
      get<Page<Market>>(
        '/markets',
        {
          search: values.search,
          wilaya: values.wilaya,
          municipality: values.municipality,
          responsibleEmployeeId: values.responsibleEmployeeId,
          assignedToMe: values.assignedToMe === '1' ? 'true' : undefined,
          includeArchived: values.archived === 'all' ? 'true' : undefined,
          archivedOnly: values.archived === 'archived' ? 'true' : undefined,
          page,
          pageSize: 50,
        },
        signal,
      ),
    [values.search, values.wilaya, values.municipality, values.responsibleEmployeeId, values.assignedToMe, values.archived, page],
  );

  return (
    <>
      <PageHeader
        title={t('nav.markets')}
        actions={
          can(me.role, 'markets.create') && (
            <Link className="btn btn-primary" to="/markets/new">
              {t('markets.new')}
            </Link>
          )
        }
      />
      <div className="filters">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('markets.searchPlaceholder')}
          aria-label={t('common.search')}
        />
        <input value={values.wilaya} onChange={(e) => set({ wilaya: e.target.value })} placeholder={t('markets.wilaya')} aria-label={t('markets.wilaya')} />
        <input
          value={values.municipality}
          onChange={(e) => set({ municipality: e.target.value })}
          placeholder={t('markets.municipality')}
          aria-label={t('markets.municipality')}
        />
        {me.role === 'employee' && (
          <label className="check">
            <input type="checkbox" checked={values.assignedToMe === '1'} onChange={(e) => set({ assignedToMe: e.target.checked ? '1' : '' })} />
            {t('markets.assignedToMe')}
          </label>
        )}
        {managers && (
          <>
            <select
              value={values.responsibleEmployeeId}
              onChange={(e) => set({ responsibleEmployeeId: e.target.value })}
              aria-label={t('markets.responsible')}
            >
              <option value="">{t('markets.anyResponsible')}</option>
              {employees.data?.items.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName}
                </option>
              ))}
            </select>
            <select value={values.archived} onChange={(e) => set({ archived: e.target.value })} aria-label={t('markets.status')}>
              <option value="">{t('markets.activeOnly')}</option>
              <option value="archived">{t('markets.archivedOnly')}</option>
              <option value="all">{t('markets.all')}</option>
            </select>
          </>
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
                      <th>{t('markets.name')}</th>
                      <th>{t('markets.owner')}</th>
                      <th>{t('markets.phone')}</th>
                      <th>{t('markets.place')}</th>
                      <th>{t('markets.responsible')}</th>
                      <th>{t('markets.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((m) => (
                      <tr key={m.id}>
                        <td>
                          <Link to={`/markets/${m.id}`}>{m.name}</Link>
                        </td>
                        <td>{m.ownerName ?? '—'}</td>
                        <td>
                          <bdi dir="ltr">{m.phone ?? '—'}</bdi>
                        </td>
                        <td>{[m.municipality, m.wilaya].filter(Boolean).join(', ') || '—'}</td>
                        <td>{m.responsibleEmployee?.displayName ?? '—'}</td>
                        <td>{m.isActive ? <Badge tone="ok">{t('markets.active')}</Badge> : <Badge>{t('markets.archived')}</Badge>}</td>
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
