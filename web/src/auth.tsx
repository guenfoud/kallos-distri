/**
 * Session + theme context. The server is the authority on every permission; the
 * session here only decides what to render.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as client from './api';
import { applyLanguage } from './i18n';
import { setCompanyTimezone } from './lib/format';
import type { CompanySettings, Lang, Preferences, SessionPayload, ThemePref } from './types';

type Status = 'loading' | 'anonymous' | 'authenticated' | 'unreachable';

interface AuthContextValue {
  status: Status;
  session: SessionPayload | null;
  company: CompanySettings | null;
  login(loginOrPhone: string, password: string): Promise<void>;
  logout(): Promise<void>;
  reload(): Promise<void>;
  setSession(s: SessionPayload): void;
  setCompany(c: CompanySettings): void;
  updatePreferences(patch: Partial<Preferences>): Promise<void>;
  theme: ThemePref;
  resolvedTheme: 'light' | 'dark';
  setTheme(t: ThemePref): void;
  setLanguage(l: Lang): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const THEME_KEY = 'sgdl_theme';

function storedTheme(): ThemePref {
  const v = localStorage.getItem(THEME_KEY);
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
}

function systemDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [session, setSessionState] = useState<SessionPayload | null>(null);
  const [company, setCompanyState] = useState<CompanySettings | null>(null);
  const [theme, setThemeState] = useState<ThemePref>(storedTheme);
  const [dark, setDark] = useState(systemDark);
  const sessionRef = useRef<SessionPayload | null>(null);

  // ── theme ────────────────────────────────────────────────────────────────
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const onChange = () => setDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const resolvedTheme: 'light' | 'dark' = theme === 'system' ? (dark ? 'dark' : 'light') : theme;
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  // ── session ──────────────────────────────────────────────────────────────
  const setSession = useCallback((s: SessionPayload) => {
    sessionRef.current = s;
    setSessionState(s);
    setStatus('authenticated');
    applyLanguage(s.preferences.language);
    setThemeState(s.preferences.theme);
    localStorage.setItem(THEME_KEY, s.preferences.theme);
  }, []);

  const clearSession = useCallback(() => {
    sessionRef.current = null;
    setSessionState(null);
    setCompanyState(null);
    setStatus('anonymous');
  }, []);

  const reload = useCallback(async () => {
    if (!client.tokens.access && !client.tokens.refresh) {
      clearSession();
      return;
    }
    try {
      setSession(await client.get<SessionPayload>('/auth/me'));
    } catch (e) {
      if (client.isApiError(e, 'NETWORK_ERROR') || (client.isApiError(e) && e.status >= 500)) {
        setStatus('unreachable');
      } else {
        client.tokens.clear();
        clearSession();
      }
    }
  }, [clearSession, setSession]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Token refreshes carry a fresh session; a failed refresh ends it.
  useEffect(
    () =>
      client.onAuthEvent((e) => {
        if (e.type === 'refreshed') setSession(e.session);
        else if (e.type === 'expired') clearSession();
        else if (e.type === 'gate') void reload();
      }),
    [clearSession, reload, setSession],
  );

  // Logging out (or in) in another tab applies here too.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== client.tokens.keys.refresh) return;
      if (e.newValue === null) clearSession();
      else if (!sessionRef.current) void reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [clearSession, reload]);

  // Company settings (time zone for dates) once the gate is passed.
  const gatePassed = !!session && !session.mustChangePassword && session.legal.accepted;
  useEffect(() => {
    if (!gatePassed) return;
    let cancelled = false;
    client
      .get<CompanySettings>('/settings/company')
      .then((c) => {
        if (cancelled) return;
        setCompanyTimezone(c.timezone);
        setCompanyState(c);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [gatePassed]);

  const login = useCallback(
    async (loginOrPhone: string, password: string) => {
      setSession(await client.login(loginOrPhone, password));
    },
    [setSession],
  );

  const logout = useCallback(async () => {
    await client.logout();
    clearSession();
  }, [clearSession]);

  const updatePreferences = useCallback(
    async (patch: Partial<Preferences>) => {
      const prefs = await client.patch<Preferences>('/settings/me', patch);
      const s = sessionRef.current;
      if (s) setSession({ ...s, preferences: prefs });
    },
    [setSession],
  );

  const setTheme = useCallback(
    (t: ThemePref) => {
      setThemeState(t);
      localStorage.setItem(THEME_KEY, t);
      if (sessionRef.current) void updatePreferences({ theme: t }).catch(() => undefined);
    },
    [updatePreferences],
  );

  const setLanguage = useCallback(
    (l: Lang) => {
      applyLanguage(l);
      if (sessionRef.current) void updatePreferences({ language: l }).catch(() => undefined);
    },
    [updatePreferences],
  );

  const setCompany = useCallback((c: CompanySettings) => {
    setCompanyTimezone(c.timezone);
    setCompanyState(c);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      company,
      login,
      logout,
      reload,
      setSession,
      setCompany,
      updatePreferences,
      theme,
      resolvedTheme,
      setTheme,
      setLanguage,
    }),
    [status, session, company, login, logout, reload, setSession, setCompany, updatePreferences, theme, resolvedTheme, setTheme, setLanguage],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}

/** The signed-in user (only inside the authenticated part of the app). */
export function useMe() {
  const { session } = useAuth();
  if (!session) throw new Error('useMe without a session');
  return session.user;
}
