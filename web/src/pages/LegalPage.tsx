import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { get } from '../api';
import { useAuth } from '../auth';
import { Async } from '../components/ui';
import { useAsync } from '../lib/hooks';

interface LegalDoc {
  document: 'terms' | 'privacy';
  version: string;
  language: string;
  title: string;
  content: string;
}

/** Terms or privacy text from the API, in the UI language (public endpoint). */
export function LegalDocument({ doc }: { doc: 'terms' | 'privacy' }) {
  const { t, i18n } = useTranslation();
  const state = useAsync((signal) => get<LegalDoc>(`/legal/${doc}`, { lang: i18n.language }, signal), [doc, i18n.language]);
  return (
    <Async state={state}>
      {(d) => (
        <article className="legal">
          <h2>{d.title}</h2>
          <p className="muted small">{t('legal.version', { version: d.version })}</p>
          {d.content.split(/\n{2,}/).map((para, i) => (
            <p key={i}>{para}</p>
          ))}
        </article>
      )}
    </Async>
  );
}

/** Public /terms and /privacy pages (reachable signed in or out). */
export default function LegalPage({ doc }: { doc: 'terms' | 'privacy' }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  return (
    <div className="public-page">
      <nav className="public-nav">
        <Link to={session ? '/' : '/login'}>{session ? t('nav.dashboard') : t('login.title')}</Link>
        <Link to={doc === 'terms' ? '/privacy' : '/terms'}>{doc === 'terms' ? t('legal.privacy') : t('legal.terms')}</Link>
      </nav>
      <div className="card wide">
        <LegalDocument doc={doc} />
      </div>
    </div>
  );
}
