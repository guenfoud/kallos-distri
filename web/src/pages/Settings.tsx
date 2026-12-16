/**
 * Per-user settings (language, theme, navigation order, favorites, profile,
 * password) and, for the CEO, company settings.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import * as client from '../api';
import { useAuth } from '../auth';
import { PasswordFields, passwordProblem } from '../components/Gate';
import { ImageInput } from '../components/Pickers';
import { ErrorMessage, Field, PageHeader, Section, SubmitBar } from '../components/ui';
import { LANGS } from '../i18n';
import { can, sectionsFor } from '../permissions';
import type { CompanySettings, Lang, ThemePref, User } from '../types';

export default function SettingsPage() {
  const { t } = useTranslation();
  const { session } = useAuth();
  if (!session) return null;
  return (
    <>
      <PageHeader title={t('nav.settings')} />
      <Preferences />
      <Navigation />
      <Profile />
      <Password />
      {can(session.user.role, 'settings.company.write') && <Company />}
      <Section title={t('legal.title')}>
        <p>
          <Link to="/terms">{t('legal.terms')}</Link> · <Link to="/privacy">{t('legal.privacy')}</Link>
        </p>
        <p className="muted small">
          {t('legal.acceptedVersions', { terms: session.legal.termsVersion, privacy: session.legal.privacyVersion })}
        </p>
      </Section>
    </>
  );
}

function Preferences() {
  const { t, i18n } = useTranslation();
  const { theme, setTheme, setLanguage } = useAuth();
  return (
    <Section title={t('settings.preferences')}>
      <div className="grid-2">
        <Field label={t('settings.language')}>
          {(id) => (
            <select id={id} value={i18n.language} onChange={(e) => setLanguage(e.target.value as Lang)}>
              {LANGS.map((l) => (
                <option key={l} value={l}>
                  {t(`languages.${l}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('settings.theme')}>
          {(id) => (
            <select id={id} value={theme} onChange={(e) => setTheme(e.target.value as ThemePref)}>
              <option value="system">{t('settings.themes.system')}</option>
              <option value="light">{t('settings.themes.light')}</option>
              <option value="dark">{t('settings.themes.dark')}</option>
            </select>
          )}
        </Field>
      </div>
      <p className="muted small">{t('settings.savedToAccount')}</p>
    </Section>
  );
}

function Navigation() {
  const { t } = useTranslation();
  const { session, updatePreferences } = useAuth();
  const [order, setOrder] = useState<string[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!session) return;
    setOrder(sectionsFor(session.user.role, session.preferences.navOrder).map((s) => s.key));
    setFavorites(session.preferences.favorites);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
    setSaved(false);
  };
  const toggleFav = (key: string) => {
    setFavorites((f) => (f.includes(key) ? f.filter((k) => k !== key) : [...f, key]));
    setSaved(false);
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await updatePreferences({ navOrder: order, favorites: favorites.filter((k) => order.includes(k)) });
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    setBusy(true);
    setError(null);
    try {
      await updatePreferences({ navOrder: [], favorites: [] });
      if (session) setOrder(sectionsFor(session.user.role, []).map((s) => s.key));
      setFavorites([]);
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t('settings.navigation')}>
      <p className="muted small">{t('settings.navigationHelp')}</p>
      <ol className="nav-order">
        {order.map((key, i) => (
          <li key={key}>
            <span className="grow">{t(`nav.${key}`)}</span>
            <label className="check small">
              <input type="checkbox" checked={favorites.includes(key)} onChange={() => toggleFav(key)} />
              {t('settings.favorite')}
            </label>
            <button type="button" className="btn btn-small" onClick={() => move(i, -1)} disabled={i === 0} aria-label={t('settings.moveUp', { name: t(`nav.${key}`) })}>
              ↑
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => move(i, 1)}
              disabled={i === order.length - 1}
              aria-label={t('settings.moveDown', { name: t(`nav.${key}`) })}
            >
              ↓
            </button>
          </li>
        ))}
      </ol>
      <p className="muted small">{t('settings.bottomBarNote')}</p>
      {saved && <div className="alert alert-success">{t('common.saved')}</div>}
      <ErrorMessage error={error} />
      <div className="form-actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
          {t('common.save')}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void reset()}>
          {t('settings.resetNavigation')}
        </button>
      </div>
    </Section>
  );
}

function Profile() {
  const { t } = useTranslation();
  const { session, setSession } = useAuth();
  const user = session?.user;
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [photo, setPhoto] = useState<string | null>(user?.profileImagePath ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  if (!session || !user) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await client.patch<User>('/users/me/profile', { displayName, phone, profileImagePath: photo });
      setSession({ ...session, user: updated });
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t('settings.profile')}>
      <form className="form" onSubmit={submit}>
        <p className="muted small">
          {t('users.username')}: <bdi dir="ltr">{user.username}</bdi> · {t(`roles.${user.role}`)}
        </p>
        <div className="grid-2">
          <Field label={t('users.displayName')} required>
            {(id) => <input id={id} value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={120} required />}
          </Field>
          <Field label={t('users.phone')}>
            {(id) => <input id={id} type="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={32} />}
          </Field>
        </div>
        <Field label={t('settings.profilePhoto')}>{(id) => <ImageInput id={id} value={photo} onChange={setPhoto} />}</Field>
        {saved && <div className="alert alert-success">{t('common.saved')}</div>}
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={t('common.save')} />
      </form>
    </Section>
  );
}

function Password() {
  const { t } = useTranslation();
  const { session, setSession } = useAuth();
  const [current, setCurrent] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(newPassword, confirm, session?.user.username ?? '');
    setLocalError(problem);
    setDone(false);
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      setSession(await client.changePassword(current, newPassword));
      setCurrent('');
      setNewPassword('');
      setConfirm('');
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t('password.title')}>
      <form className="form" onSubmit={submit}>
        <Field label={t('password.current')} required>
          {(id) => <input id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />}
        </Field>
        <PasswordFields newPassword={newPassword} confirm={confirm} setNewPassword={setNewPassword} setConfirm={setConfirm} />
        <p className="muted small">{t('password.signsOutOthers')}</p>
        {localError && (
          <div className="alert alert-error" role="alert">
            {t(localError)}
          </div>
        )}
        {done && <div className="alert alert-success">{t('password.changed')}</div>}
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={t('password.change')} />
      </form>
    </Section>
  );
}

function Company() {
  const { t } = useTranslation();
  const { company, setCompany } = useAuth();
  const [form, setForm] = useState({ name: '', address: '', phone: '', timezone: 'Africa/Algiers', logoPath: null as string | null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (company)
      setForm({
        name: company.name,
        address: company.address ?? '',
        phone: company.phone ?? '',
        timezone: company.timezone,
        logoPath: company.logoPath,
      });
  }, [company]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      setCompany(await client.patch<CompanySettings>('/settings/company', form));
      setSaved(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t('settings.company')}>
      <form className="form" onSubmit={submit}>
        <div className="grid-2">
          <Field label={t('settings.companyName')} required>
            {(id) => <input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={120} required />}
          </Field>
          <Field label={t('users.phone')}>
            {(id) => <input id={id} type="tel" dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={40} />}
          </Field>
          <Field label={t('markets.address')}>
            {(id) => <input id={id} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} maxLength={300} />}
          </Field>
          <Field label={t('settings.timezone')} hint={t('settings.timezoneHelp')}>
            {(id) => <input id={id} dir="ltr" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} required />}
          </Field>
        </div>
        <Field label={t('settings.logo')}>{(id) => <ImageInput id={id} value={form.logoPath} onChange={(p) => setForm({ ...form, logoPath: p })} />}</Field>
        <p className="muted small">{t('settings.companyNote')}</p>
        {saved && <div className="alert alert-success">{t('common.saved')}</div>}
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={t('common.save')} />
      </form>
    </Section>
  );
}
