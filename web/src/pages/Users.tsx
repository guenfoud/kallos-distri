import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { get, patch, post } from '../api';
import { useMe } from '../auth';
import { Async, Badge, Empty, ErrorMessage, Field, Loading, PageHeader, Pager, Section, SubmitBar, TableWrap } from '../components/ui';
import { fmtDateTime } from '../lib/format';
import { useAsync, useDebounced, useFilters } from '../lib/hooks';
import { can } from '../permissions';
import type { Page, Role, User } from '../types';

const ROLES: Role[] = ['ceo', 'superviser', 'stocker', 'employee'];
const FILTERS = ['search', 'role', 'active'] as const;

export default function UsersList() {
  const { t } = useTranslation();
  const me = useMe();
  const { values, page, set } = useFilters(FILTERS);
  const [search, setSearch] = useState(values.search);
  const debounced = useDebounced(search);
  useEffect(() => {
    if (debounced !== values.search) set({ search: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  const state = useAsync(
    (signal) =>
      get<Page<User>>(
        '/users',
        { search: values.search, role: values.role, isActive: values.active === '' ? undefined : values.active, page, pageSize: 50 },
        signal,
      ),
    [values.search, values.role, values.active, page],
  );
  return (
    <>
      <PageHeader
        title={t('nav.users')}
        actions={
          can(me.role, 'users.create') && (
            <Link className="btn btn-primary" to="/users/new">
              {t('users.new')}
            </Link>
          )
        }
      />
      {me.role === 'superviser' && <p className="muted small">{t('users.superviserScope')}</p>}
      <div className="filters">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('users.searchPlaceholder')} aria-label={t('common.search')} />
        {me.role === 'ceo' && (
          <select value={values.role} onChange={(e) => set({ role: e.target.value })} aria-label={t('users.role')}>
            <option value="">{t('users.anyRole')}</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`roles.${r}`)}
              </option>
            ))}
          </select>
        )}
        <select value={values.active} onChange={(e) => set({ active: e.target.value })} aria-label={t('users.status')}>
          <option value="">{t('users.anyStatus')}</option>
          <option value="true">{t('users.active')}</option>
          <option value="false">{t('users.inactive')}</option>
        </select>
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
                      <th>{t('users.displayName')}</th>
                      <th>{t('users.username')}</th>
                      <th>{t('users.phone')}</th>
                      <th>{t('users.role')}</th>
                      <th>{t('users.status')}</th>
                      <th>{t('users.lastLogin')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <Link to={`/users/${u.id}`}>{u.displayName}</Link>
                        </td>
                        <td dir="ltr">{u.username}</td>
                        <td dir="ltr">{u.phone ?? '—'}</td>
                        <td>{t(`roles.${u.role}`)}</td>
                        <td>
                          {u.isActive ? <Badge tone="ok">{t('users.active')}</Badge> : <Badge>{t('users.inactive')}</Badge>}
                          {u.mustChangePassword && (
                            <>
                              {' '}
                              <Badge tone="warn">{t('users.tempPassword')}</Badge>
                            </>
                          )}
                        </td>
                        <td>{fmtDateTime(u.lastLoginAt)}</td>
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

/** Shows a temporary password once; it is never retrievable again. */
function TempPassword({ value, user }: { value: string; user: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="alert alert-success" role="status">
      <p>{t('users.tempPasswordFor', { user })}</p>
      <p>
        <code className="big" dir="ltr">
          {value}
        </code>{' '}
        <button
          type="button"
          className="btn btn-small"
          onClick={() =>
            void navigator.clipboard?.writeText(value).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? t('common.copied') : t('common.copy')}
        </button>
      </p>
      <p className="small">{t('users.tempPasswordOnce')}</p>
    </div>
  );
}

export function UserCreate() {
  const { t } = useTranslation();
  const me = useMe();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<Role>('employee');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [created, setCreated] = useState<{ user: User; temporaryPassword: string } | null>(null);
  const roles = me.role === 'ceo' ? ROLES : (['employee'] as Role[]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setCreated(await post<{ user: User; temporaryPassword: string }>('/users', { username, displayName, phone, role }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('users.new')}
        back={
          <Link to="/users" className="back">
            ← {t('nav.users')}
          </Link>
        }
      />
      {created ? (
        <div className="card">
          <TempPassword value={created.temporaryPassword} user={created.user.username} />
          <div className="row">
            <Link className="btn" to={`/users/${created.user.id}`}>
              {t('users.open')}
            </Link>
            <Link className="btn" to="/users">
              {t('nav.users')}
            </Link>
          </div>
        </div>
      ) : (
        <form className="card form" onSubmit={submit}>
          <div className="grid-2">
            <Field label={t('users.username')} required hint={t('users.usernameRule')}>
              {(id) => (
                <input
                  id={id}
                  dir="ltr"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase())}
                  pattern="[a-z0-9._\-]{3,32}"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                />
              )}
            </Field>
            <Field label={t('users.displayName')} required>
              {(id) => <input id={id} value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={120} required />}
            </Field>
            <Field label={t('users.phone')}>
              {(id) => <input id={id} type="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={32} />}
            </Field>
            <Field label={t('users.role')} required>
              {(id) => (
                <select id={id} value={role} onChange={(e) => setRole(e.target.value as Role)}>
                  {roles.map((r) => (
                    <option key={r} value={r}>
                      {t(`roles.${r}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <p className="muted small">{t('users.createNote')}</p>
          <ErrorMessage error={error} />
          <SubmitBar busy={busy} label={t('users.create')} />
        </form>
      )}
    </>
  );
}

export function UserEdit() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const me = useMe();
  const state = useAsync((signal) => get<User>(`/users/${id}`, undefined, signal), [id]);
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<Role>('employee');
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [temp, setTemp] = useState<string | null>(null);

  useEffect(() => {
    const u = state.data;
    if (!u) return;
    setDisplayName(u.displayName);
    setPhone(u.phone ?? '');
    setRole(u.role);
    setIsActive(u.isActive);
  }, [state.data]);

  if (state.error) return <ErrorMessage error={state.error} />;
  if (!state.data) return <Loading />;
  const u = state.data;
  const self = u.id === me.id;
  const canRoles = can(me.role, 'users.manageRoles') && !self;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const body: Record<string, unknown> = { displayName, phone };
      if (!self) body.isActive = isActive;
      if (canRoles && role !== u.role) body.role = role;
      state.setData(await patch<User>(`/users/${u.id}`, body));
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async () => {
    if (!window.confirm(t('users.confirmReset', { user: u.username }))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post<{ temporaryPassword: string }>(`/users/${u.id}/reset-password`);
      setTemp(res.temporaryPassword);
      state.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={u.displayName}
        back={
          <Link to="/users" className="back">
            ← {t('nav.users')}
          </Link>
        }
      />
      {temp && <TempPassword value={temp} user={u.username} />}
      <Section title={t('users.account')}>
        <dl className="details">
          <dt>{t('users.username')}</dt>
          <dd dir="ltr">{u.username}</dd>
          <dt>{t('users.lastLogin')}</dt>
          <dd>{fmtDateTime(u.lastLoginAt)}</dd>
          <dt>{t('common.created')}</dt>
          <dd>{fmtDateTime(u.createdAt)}</dd>
        </dl>
      </Section>
      <form className="card form" onSubmit={submit}>
        <div className="grid-2">
          <Field label={t('users.displayName')} required>
            {(fid) => <input id={fid} value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={120} required />}
          </Field>
          <Field label={t('users.phone')}>
            {(fid) => <input id={fid} type="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={32} />}
          </Field>
          <Field label={t('users.role')}>
            {(fid) => (
              <select id={fid} value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={!canRoles}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {t(`roles.${r}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        {!self && (
          <label className="check">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            {t('users.active')}
          </label>
        )}
        {self && <p className="muted small">{t('users.selfNote')}</p>}
        {saved && <div className="alert alert-success">{t('common.saved')}</div>}
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={t('common.save')}>
          {can(me.role, 'users.resetPassword') && !self && (
            <button type="button" className="btn btn-danger-outline" disabled={busy} onClick={() => void resetPassword()}>
              {t('users.resetPassword')}
            </button>
          )}
        </SubmitBar>
      </form>
    </>
  );
}
