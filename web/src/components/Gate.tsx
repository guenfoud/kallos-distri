/**
 * Access gates, in the order the API enforces them:
 *  1. signed in (else /login)
 *  2. temporary password changed (403 MUST_CHANGE_PASSWORD otherwise)
 *  3. current Terms and Privacy accepted (403 LEGAL_ACCEPTANCE_REQUIRED otherwise)
 * Guard hides pages a role cannot open; the API refuses them anyway.
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useLocation } from 'react-router';
import * as client from '../api';
import { useAuth } from '../auth';
import { can, type Permission } from '../permissions';
import type { SessionPayload } from '../types';
import { LegalDocument } from '../pages/LegalPage';
import { ErrorMessage, Field, Loading, SubmitBar } from './ui';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, session, reload } = useAuth();
  const location = useLocation();
  const { t } = useTranslation();
  if (status === 'loading') {
    return (
      <div className="center-page">
        <Loading />
      </div>
    );
  }
  if (status === 'unreachable') {
    return (
      <div className="center-page">
        <div className="card narrow">
          <h1>{t('errors.unreachableTitle')}</h1>
          <p>{t('errors.NETWORK_ERROR')}</p>
          <button type="button" className="btn btn-primary" onClick={() => void reload()}>
            {t('common.retry')}
          </button>
        </div>
      </div>
    );
  }
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (session.mustChangePassword) return <ForcePasswordChange />;
  if (!session.legal.accepted) return <LegalGate />;
  return <>{children}</>;
}

export function Guard({ perm, children }: { perm: Permission; children: ReactNode }) {
  const { session } = useAuth();
  if (!can(session?.user.role, perm)) return <Forbidden />;
  return <>{children}</>;
}

export function Forbidden() {
  const { t } = useTranslation();
  return (
    <div className="card narrow">
      <h1>{t('errors.forbiddenTitle')}</h1>
      <p>{t('errors.FORBIDDEN')}</p>
      <Link to="/" className="btn">
        {t('nav.dashboard')}
      </Link>
    </div>
  );
}

export function PasswordFields({
  newPassword,
  confirm,
  setNewPassword,
  setConfirm,
}: {
  newPassword: string;
  confirm: string;
  setNewPassword: (v: string) => void;
  setConfirm: (v: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Field label={t('password.new')} hint={t('password.policy')} required>
        {(id) => (
          <input
            id={id}
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            minLength={8}
            maxLength={128}
            required
          />
        )}
      </Field>
      <Field label={t('password.confirm')} required>
        {(id) => (
          <input
            id={id}
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            minLength={8}
            maxLength={128}
            required
          />
        )}
      </Field>
    </>
  );
}

/** Client-side mirror of the server policy (8–128, a letter, a digit, not the username). */
export function passwordProblem(pw: string, confirm: string, username: string): string | null {
  if (pw !== confirm) return 'password.mismatch';
  if (pw.length < 8 || pw.length > 128 || !/\p{L}/u.test(pw) || !/\p{Nd}/u.test(pw) || pw.toLowerCase() === username.toLowerCase()) {
    return 'errors.WEAK_PASSWORD';
  }
  return null;
}

function ForcePasswordChange() {
  const { t } = useTranslation();
  const { session, setSession, logout } = useAuth();
  const [current, setCurrent] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(newPassword, confirm, session?.user.username ?? '');
    setLocalError(problem);
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      setSession(await client.changePassword(current, newPassword));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-page">
      <form className="card narrow" onSubmit={submit}>
        <h1>{t('password.mustChangeTitle')}</h1>
        <p>{t('password.mustChangeText')}</p>
        <Field label={t('password.current')} required>
          {(id) => (
            <input
              id={id}
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              required
            />
          )}
        </Field>
        <PasswordFields newPassword={newPassword} confirm={confirm} setNewPassword={setNewPassword} setConfirm={setConfirm} />
        {localError && (
          <div className="alert alert-error" role="alert">
            {t(localError)}
          </div>
        )}
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={t('password.change')}>
          <button type="button" className="btn" onClick={() => void logout()}>
            {t('nav.logout')}
          </button>
        </SubmitBar>
      </form>
    </div>
  );
}

function LegalGate() {
  const { t } = useTranslation();
  const { session, setSession, logout } = useAuth();
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!session) return null;
  const legal = session.legal;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!legal.termsAccepted) await client.post('/legal/accept', { document: 'terms', version: legal.termsVersion });
      if (!legal.privacyAccepted) await client.post('/legal/accept', { document: 'privacy', version: legal.privacyVersion });
      setSession(await client.get<SessionPayload>('/auth/me'));
    } catch (err) {
      setError(err);
      // A newer version may have been published meanwhile: show it.
      if (client.isApiError(err, 'LEGAL_VERSION_OUTDATED')) {
        try {
          setSession(await client.get<SessionPayload>('/auth/me'));
        } catch {
          /* keep the error */
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const ready = (legal.termsAccepted || terms) && (legal.privacyAccepted || privacy);
  return (
    <div className="center-page">
      <form className="card wide" onSubmit={submit}>
        <h1>{t('legal.gateTitle')}</h1>
        <p>{t('legal.gateText')}</p>
        {!legal.termsAccepted && (
          <>
            <div className="legal-box">
              <LegalDocument doc="terms" />
            </div>
            <label className="check">
              <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
              {t('legal.acceptTerms', { version: legal.termsVersion })}
            </label>
          </>
        )}
        {!legal.privacyAccepted && (
          <>
            <div className="legal-box">
              <LegalDocument doc="privacy" />
            </div>
            <label className="check">
              <input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} />
              {t('legal.acceptPrivacy', { version: legal.privacyVersion })}
            </label>
          </>
        )}
        <ErrorMessage error={error} />
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={!ready || busy}>
            {busy ? t('common.saving') : t('legal.accept')}
          </button>
          <button type="button" className="btn" onClick={() => void logout()}>
            {t('nav.logout')}
          </button>
        </div>
      </form>
    </div>
  );
}
