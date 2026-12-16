/**
 * App shell.
 *  - ≥901px: sidebar (favorites, then every section the role may open, in the
 *    user's order) and a top bar with the global search.
 *  - ≤900px: fixed bottom bar Dashboard · Markets · Visits · Orders · More; "More"
 *    opens a bottom sheet with the remaining sections and Logout.
 * Sections are filtered with the same role table as the API (permissions.ts).
 */
import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth';
import { Loading } from './ui';
import { BOTTOM_BAR, sectionsFor, type Section } from '../permissions';

function isActive(pathname: string, path: string) {
  return path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`);
}

function NavList({ sections, label }: { sections: Section[]; label?: string }) {
  const { t } = useTranslation();
  return (
    <ul className="nav-list" aria-label={label}>
      {sections.map((s) => (
        <li key={s.key}>
          <NavLink to={s.path} end={s.path === '/'} className={({ isActive: a }) => (a ? 'active' : undefined)}>
            {t(`nav.${s.key}`)}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

export function GlobalSearch() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  useEffect(() => {
    if (location.pathname === '/search') setQ(params.get('q') ?? '');
  }, [location.pathname, params]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = q.trim();
    if (v.length >= 2) navigate(`/search?q=${encodeURIComponent(v)}`);
  };
  return (
    <form className="global-search" role="search" onSubmit={submit}>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t('search.placeholder')}
        aria-label={t('search.placeholder')}
        minLength={2}
        maxLength={100}
      />
      <button type="submit" className="btn">
        {t('search.go')}
      </button>
    </form>
  );
}

function MoreSheet({ sections, onClose, onLogout }: { sections: Section[]; onClose: () => void; onLogout: () => void }) {
  const { t } = useTranslation();
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = sheetRef.current?.querySelector<HTMLElement>('a, button');
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && sheetRef.current) {
        // keep focus inside the sheet
        const items = [...sheetRef.current.querySelectorAll<HTMLElement>('a, button')];
        const firstEl = items[0];
        const lastEl = items[items.length - 1];
        if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-scroll');
    };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t('nav.more')}
        ref={sheetRef}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-header">
          <h2>{t('nav.more')}</h2>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
        <NavList sections={sections} />
        <button type="button" className="btn btn-block btn-danger-outline" onClick={onLogout}>
          {t('nav.logout')}
        </button>
      </div>
    </div>
  );
}

export default function Layout() {
  const { t } = useTranslation();
  const { session, company, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [sheetOpen, setSheetOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);

  useEffect(() => setSheetOpen(false), [location.pathname]);

  if (!session) return null;
  const { user, preferences } = session;
  const sections = sectionsFor(user.role, preferences.navOrder);
  const favorites = sections.filter((s) => preferences.favorites.includes(s.key));
  const bottom = BOTTOM_BAR.map((k) => sections.find((s) => s.key === k)).filter((s): s is Section => !!s);
  const more = sections.filter((s) => !BOTTOM_BAR.includes(s.key));
  const moreActive = more.some((s) => isActive(location.pathname, s.path));

  const doLogout = async () => {
    setSheetOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };
  const closeSheet = () => {
    setSheetOpen(false);
    moreButton.current?.focus();
  };

  return (
    <div className="app">
      <a href="#main" className="skip-link">
        {t('common.skipToContent')}
      </a>

      <aside className="sidebar">
        <div className="brand">{company?.name ?? 'Kallos Distri'}</div>
        <nav aria-label={t('nav.main')}>
          {favorites.length > 0 && (
            <>
              <h3 className="nav-heading">{t('nav.favorites')}</h3>
              <NavList sections={favorites} label={t('nav.favorites')} />
              <h3 className="nav-heading">{t('nav.all')}</h3>
            </>
          )}
          <NavList sections={sections} />
        </nav>
        <div className="sidebar-user">
          <div>
            <strong>{user.displayName}</strong>
            <div className="muted small">{t(`roles.${user.role}`)}</div>
          </div>
          <button type="button" className="btn btn-block" onClick={() => void doLogout()}>
            {t('nav.logout')}
          </button>
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <span className="topbar-brand">{company?.name ?? 'Kallos Distri'}</span>
          <GlobalSearch />
          <span className="topbar-user muted small">
            {user.displayName} · {t(`roles.${user.role}`)}
          </span>
        </header>
        <main id="main" className="content" tabIndex={-1}>
          {/* Pages load on first visit (App.tsx); the menus stay in place meanwhile. */}
          <Suspense fallback={<Loading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      <nav className="bottombar" aria-label={t('nav.main')}>
        {bottom.map((s) => (
          <NavLink key={s.key} to={s.path} end={s.path === '/'} className={({ isActive: a }) => (a ? 'active' : undefined)}>
            {t(`navShort.${s.key}`)}
          </NavLink>
        ))}
        <button
          type="button"
          ref={moreButton}
          className={moreActive || sheetOpen ? 'active' : undefined}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          onClick={() => setSheetOpen(true)}
        >
          {t('navShort.more')}
        </button>
      </nav>

      {sheetOpen && <MoreSheet sections={more} onClose={closeSheet} onLogout={() => void doLogout()} />}
    </div>
  );
}
