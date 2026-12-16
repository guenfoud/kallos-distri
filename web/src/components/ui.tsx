import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api';
import i18n from '../i18n';
import { MoneyError, formatDZD } from '../lib/money';

// ── errors ──────────────────────────────────────────────────────────────────

/** Translates an API error code (errors.CODE), falling back to a generic text. */
export function errorText(e: unknown): string {
  const t = i18n.t.bind(i18n);
  if (e instanceof ApiError) {
    const key = `errors.${e.code}`;
    const d = (e.details && typeof e.details === 'object' ? e.details : {}) as Record<string, unknown>;
    const vars: Record<string, string> = {};
    if (typeof d.balanceCentimes === 'number') vars.balance = formatDZD(d.balanceCentimes);
    if (typeof d.status === 'string') vars.status = t(`orderStatus.${d.status}`);
    if (i18n.exists(key)) return t(key, vars);
    if (e.status >= 500) return t('errors.INTERNAL');
    return t('errors.generic', { code: e.code });
  }
  if (e instanceof MoneyError) return t(`errors.${e.code}`);
  return t('errors.unexpected');
}

export function ErrorMessage({ error, children }: { error: unknown; children?: ReactNode }) {
  const { t } = useTranslation();
  if (!error) return null;
  const validation =
    error instanceof ApiError && error.code === 'VALIDATION' && Array.isArray(error.details)
      ? (error.details as { path: string; message: string }[])
      : null;
  return (
    <div className="alert alert-error" role="alert">
      <p>{errorText(error)}</p>
      {validation && validation.length > 0 && (
        <ul className="small">
          {validation.map((v, i) => (
            <li key={i}>
              <code>{v.path || t('common.request')}</code>: {v.message}
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  );
}

/**
 * 409 VERSION_CONFLICT: someone else changed the record. Nothing is retried or
 * overwritten; the person reloads the latest version and decides. The alert
 * scrolls into view and takes focus, because the action that caused it (a Save
 * button at the bottom of a long form) is often far from where it renders.
 */
export function ConflictAlert({ text, onRefresh, disabled }: { text: ReactNode; onRefresh: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'center' });
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={ref} tabIndex={-1} className="alert alert-error" role="alert" data-testid="version-conflict">
      <p>
        <strong>{t('orders.conflictTitle')}</strong>
      </p>
      <p>{text}</p>
      <button type="button" className="btn btn-primary" onClick={onRefresh} disabled={disabled}>
        {t('orders.conflictRefresh')}
      </button>
    </div>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'success' | 'warning'; children: ReactNode }) {
  return (
    <div className={`alert alert-${kind}`} role="status">
      {children}
    </div>
  );
}

// ── layout bits ─────────────────────────────────────────────────────────────

export function PageHeader({ title, actions, back }: { title: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        {back}
        <h1>{title}</h1>
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

export function Section({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <div className="card-header">
        <h2>{title}</h2>
        {actions && <div className="actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function Loading() {
  const { t } = useTranslation();
  return (
    <p className="muted" role="status" aria-live="polite">
      {t('common.loading')}
    </p>
  );
}

export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  return <p className="muted empty">{children ?? t('common.empty')}</p>;
}

/** Renders the async states of a load; children only once data is present. */
export function Async<T>({
  state,
  children,
}: {
  state: { data: T | undefined; error: unknown; loading: boolean };
  children: (data: T) => ReactNode;
}) {
  if (state.error) return <ErrorMessage error={state.error} />;
  if (state.data === undefined) return state.loading ? <Loading /> : null;
  return <>{children(state.data)}</>;
}

// ── values ──────────────────────────────────────────────────────────────────

/** Money is always "1,250.50 DA" and kept left-to-right inside Arabic text. */
export function Money({ c, strong }: { c: number | null | undefined; strong?: boolean }) {
  if (c === null || c === undefined) return <span className="muted">—</span>;
  const text = formatDZD(c);
  return (
    <bdi className={`money${strong ? ' strong' : ''}`} dir="ltr">
      {text}
    </bdi>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'info'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

const ORDER_TONES: Record<string, 'neutral' | 'ok' | 'warn' | 'bad' | 'info'> = {
  submitted: 'info',
  approved: 'ok',
  rejected: 'bad',
  prepared: 'warn',
  delivered: 'ok',
  cancelled: 'neutral',
};

export function OrderStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return <Badge tone={ORDER_TONES[status] ?? 'neutral'}>{t(`orderStatus.${status}`)}</Badge>;
}

const VISIT_TONES: Record<string, 'neutral' | 'ok' | 'warn' | 'bad' | 'info'> = {
  open: 'info',
  completed: 'ok',
  cancelled: 'neutral',
  auto_closed: 'warn',
};

export function VisitStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return <Badge tone={VISIT_TONES[status] ?? 'neutral'}>{t(`visitStatus.${status}`)}</Badge>;
}

// ── forms ───────────────────────────────────────────────────────────────────

export function Field({
  label,
  hint,
  children,
  required,
}: {
  label: ReactNode;
  hint?: ReactNode;
  required?: boolean;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      {children(id)}
      {hint && <small className="muted">{hint}</small>}
    </div>
  );
}

export function SubmitBar({ busy, label, children }: { busy: boolean; label: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="form-actions">
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? t('common.saving') : label}
      </button>
      {children}
    </div>
  );
}

// ── pagination ──────────────────────────────────────────────────────────────

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize && page === 1) return <p className="muted small">{t('common.totalCount', { n: total })}</p>;
  return (
    <nav className="pager" aria-label={t('common.pagination')}>
      <button type="button" className="btn" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('common.previous')}
      </button>
      <span className="muted small">{t('common.pageOf', { page, pages, n: total })}</span>
      <button type="button" className="btn" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t('common.next')}
      </button>
    </nav>
  );
}

/** Wraps wide tables so they scroll horizontally on small screens. */
export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="table-wrap">{children}</div>;
}
