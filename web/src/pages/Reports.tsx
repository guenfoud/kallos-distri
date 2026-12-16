import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadFile, get } from '../api';
import { Async, Empty, ErrorMessage, Money, PageHeader, TableWrap } from '../components/ui';
import { fmtDateTime, fmtDayKey, fmtInt } from '../lib/format';
import { useAsync, useFilters } from '../lib/hooks';
import { PERIODS, REPORT_TYPES, type ReportResult, type ReportType } from '../types';

const FILTERS = ['type', 'period', 'from', 'to'] as const;
const DEBT_TYPES: ReportType[] = ['debts', 'debt_total', 'paid', 'unpaid', 'partial'];

function Cell({ col, value }: { col: ReportResult['columns'][number]; value: string | number | null | undefined }) {
  const { t } = useTranslation();
  if (value === null || value === undefined) return <>—</>;
  if (col.kind === 'money') return <Money c={Number(value)} />;
  if (col.kind === 'int') return <>{fmtInt(Number(value))}</>;
  if (col.kind === 'date') return <>{String(value).length === 10 ? fmtDayKey(String(value)) : fmtDateTime(String(value))}</>;
  if (col.key === 'method') return <>{t(`paymentMethod.${value}`)}</>;
  return <>{value}</>;
}

export default function ReportsPage() {
  const { t, i18n } = useTranslation();
  const { values, set } = useFilters(FILTERS);
  const type = (REPORT_TYPES as readonly string[]).includes(values.type) ? (values.type as ReportType) : 'sales';
  const period = values.period || (DEBT_TYPES.includes(type) ? 'all' : 'month');
  const custom = period === 'custom';
  const ready = !custom || (!!values.from && !!values.to);
  const query = { type, period, from: custom ? values.from : undefined, to: custom ? values.to : undefined };
  const state = useAsync(
    (signal) => (ready ? get<ReportResult>('/reports/financial', query, signal) : Promise.resolve(null)),
    [type, period, values.from, values.to, ready],
  );
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<unknown>(null);

  const exportAs = async (format: 'pdf' | 'xlsx' | 'csv') => {
    setExporting(format);
    setExportError(null);
    try {
      await downloadFile('/reports/financial/export', { ...query, format, lang: i18n.language }, `report-${type}.${format}`);
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(null);
    }
  };

  return (
    <>
      <PageHeader title={t('nav.reports')} />
      <div className="filters">
        <label className="inline">
          {t('reports.type')}{' '}
          <select value={type} onChange={(e) => set({ type: e.target.value, period: '' })}>
            {REPORT_TYPES.map((r) => (
              <option key={r} value={r}>
                {t(`reports.types.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          {t('reports.period')}{' '}
          <select value={period} onChange={(e) => set({ period: e.target.value })}>
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {t(`reports.periods.${p}`)}
              </option>
            ))}
          </select>
        </label>
        {custom && (
          <>
            <label className="inline">
              {t('common.from')} <input type="date" value={values.from} onChange={(e) => set({ from: e.target.value })} />
            </label>
            <label className="inline">
              {t('common.to')} <input type="date" value={values.to} onChange={(e) => set({ to: e.target.value })} />
            </label>
          </>
        )}
      </div>
      <p className="muted small">{DEBT_TYPES.includes(type) ? t('reports.debtNote') : t('reports.salesNote')}</p>
      <div className="row">
        {(['pdf', 'xlsx', 'csv'] as const).map((f) => (
          <button key={f} type="button" className="btn" disabled={!ready || !!exporting} onClick={() => void exportAs(f)}>
            {exporting === f ? t('reports.exporting') : t('reports.export', { format: f.toUpperCase() })}
          </button>
        ))}
      </div>
      <ErrorMessage error={exportError} />
      {!ready ? (
        <p className="muted">{t('reports.pickDates')}</p>
      ) : (
        <Async state={state}>
          {(r) =>
            r && (
              <>
                <p className="muted small">
                  {t('reports.range', { from: fmtDateTime(r.from), to: fmtDateTime(r.to), tz: r.timezone })}
                </p>
                {r.rows.length === 0 ? (
                  <Empty />
                ) : (
                  <TableWrap>
                    <table>
                      <thead>
                        <tr>
                          {r.columns.map((c) => (
                            <th key={c.key} className={c.kind === 'money' || c.kind === 'int' ? 'num' : undefined}>
                              {t(`reports.columns.${c.key}`)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {r.rows.map((row, i) => (
                          <tr key={i}>
                            {r.columns.map((c) => (
                              <td key={c.key} className={c.kind === 'money' || c.kind === 'int' ? 'num' : undefined}>
                                <Cell col={c} value={row[c.key]} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                      {r.type !== 'debt_total' && (
                        <tfoot>
                          <tr>
                            {r.columns.map((c, i) => (
                              <td key={c.key} className={c.kind === 'money' || c.kind === 'int' ? 'num' : undefined}>
                                {i === 0 ? (
                                  <strong>{t('reports.total')}</strong>
                                ) : r.totals[c.key] !== undefined ? (
                                  <strong>
                                    <Cell col={c} value={r.totals[c.key]} />
                                  </strong>
                                ) : null}
                              </td>
                            ))}
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </TableWrap>
                )}
              </>
            )
          }
        </Async>
      )}
    </>
  );
}
