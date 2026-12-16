import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../auth';
import { ErrorMessage, Field } from '../components/ui';
import { LANGS } from '../i18n';
import type { Lang } from '../types';

export default function Login() {
  const { t, i18n } = useTranslation();
  const { session, login, setLanguage, theme, setTheme } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const from = (location.state as { from?: string } | null)?.from;
  const target = from && from.startsWith('/') && !from.startsWith('//') && from !== '/login' ? from : '/';
  if (session) return <Navigate to={target} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(identifier.trim(), password);
      navigate(target, { replace: true });
    } catch (err) {
      setError(err);
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-page">
      <form className="card narrow" onSubmit={submit} noValidate>
        <h1>Kallos Distri</h1>
        <p className="muted">{t('login.subtitle')}</p>
        <Field label={t('login.identifier')} required>
          {(id) => (
            <input
              id={id}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={64}
            />
          )}
        </Field>
        <Field label={t('login.password')} required>
          {(id) => (
            <input
              id={id}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              maxLength={256}
            />
          )}
        </Field>
        <ErrorMessage error={error} />
        <div className="form-actions">
          <button type="submit" className="btn btn-primary btn-block" disabled={busy || !identifier.trim() || !password}>
            {busy ? t('login.signingIn') : t('login.submit')}
          </button>
        </div>
        <div className="row spread small">
          <label className="inline">
            {t('settings.language')}{' '}
            <select value={i18n.language} onChange={(e) => setLanguage(e.target.value as Lang)}>
              {LANGS.map((l) => (
                <option key={l} value={l}>
                  {t(`languages.${l}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="inline">
            {t('settings.theme')}{' '}
            <select value={theme} onChange={(e) => setTheme(e.target.value as typeof theme)}>
              <option value="system">{t('settings.themes.system')}</option>
              <option value="light">{t('settings.themes.light')}</option>
              <option value="dark">{t('settings.themes.dark')}</option>
            </select>
          </label>
        </div>
        <p className="small muted">
          <Link to="/terms">{t('legal.terms')}</Link> · <Link to="/privacy">{t('legal.privacy')}</Link>
        </p>
      </form>
    </div>
  );
}
