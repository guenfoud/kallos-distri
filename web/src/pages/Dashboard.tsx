import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { get } from '../api';
import { useAuth } from '../auth';
import { Async, Money, PageHeader, Section } from '../components/ui';
import { fmtDateTime, fmtInt } from '../lib/format';
import { useAsync } from '../lib/hooks';
import { can, sectionsFor } from '../permissions';

type Dashboard = Record<string, unknown> & { role: string };

function Stat({ label, children, to }: { label: string; children: ReactNode; to?: string }) {
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{children}</span>
    </>
  );
  return to ? (
    <Link className="stat" to={to}>
      {body}
    </Link>
  ) : (
    <div className="stat">{body}</div>
  );
}

const n = (v: unknown) => fmtInt(typeof v === 'number' ? v : 0);
const c = (v: unknown) => <Money c={typeof v === 'number' ? v : 0} />;

export default function DashboardPage() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const state = useAsync((signal) => get<Dashboard>('/reports/dashboard', undefined, signal), []);
  if (!session) return null;
  const { user, preferences } = session;
  const favorites = sectionsFor(user.role, preferences.navOrder).filter((s) => preferences.favorites.includes(s.key) && s.key !== 'dashboard');

  return (
    <>
      <PageHeader
        title={t('dashboard.title')}
        actions={
          <>
            {can(user.role, 'orders.create') && (
              <Link className="btn btn-primary" to="/orders/new">
                {t('orders.new')}
              </Link>
            )}
            {can(user.role, 'markets.create') && (
              <Link className="btn" to="/markets/new">
                {t('markets.new')}
              </Link>
            )}
          </>
        }
      />
      <p className="muted">{t('dashboard.hello', { name: user.displayName, role: t(`roles.${user.role}`) })}</p>

      <Async state={state}>
        {(d) => (
          <>
            {d.role === 'employee' && (
              <>
                <Section title={t('dashboard.currentVisit')}>
                  {d.openVisit ? (
                    <p>
                      {t('dashboard.openVisitAt', {
                        market: (d.openVisit as { market: { name: string } }).market.name,
                        time: fmtDateTime((d.openVisit as { checkInAt: string }).checkInAt),
                      })}{' '}
                      <Link className="btn btn-small" to={`/visits/${(d.openVisit as { id: string }).id}/checkout`}>
                        {t('visits.checkout')}
                      </Link>
                    </p>
                  ) : (
                    <p className="muted">
                      {t('dashboard.noOpenVisit')} <Link to="/visits">{t('visits.checkin')}</Link>
                    </p>
                  )}
                </Section>
                <div className="stats">
                  <Stat label={t('dashboard.visitsToday')} to="/visits">
                    {n(d.visitsToday)}
                  </Stat>
                  <Stat label={t('dashboard.ordersToday')} to="/orders">
                    {n(d.ordersToday)}
                  </Stat>
                  <Stat label={t('dashboard.ordersSubmitted')} to="/orders?status=submitted">
                    {n(d.ordersSubmitted)}
                  </Stat>
                  <Stat label={t('dashboard.ordersRejected')} to="/orders?status=rejected">
                    {n(d.ordersRejected)}
                  </Stat>
                  <Stat label={t('dashboard.collectedToday')} to="/payments">
                    {c(d.collectedTodayCentimes)}
                  </Stat>
                  <Stat label={t('dashboard.myMarkets')} to="/markets?assignedToMe=1">
                    {n(d.myMarkets)}
                  </Stat>
                </div>
              </>
            )}

            {d.role === 'stocker' && (
              <div className="stats">
                <Stat label={t('dashboard.ordersSubmitted')} to="/orders?status=submitted">
                  {n(d.ordersSubmitted)}
                </Stat>
                <Stat label={t('dashboard.ordersApproved')} to="/orders?status=approved">
                  {n(d.ordersApproved)}
                </Stat>
                <Stat label={t('dashboard.ordersPrepared')} to="/orders?status=prepared">
                  {n(d.ordersPrepared)}
                </Stat>
                <Stat label={t('dashboard.deliveredToday')}>{n(d.deliveredToday)}</Stat>
                <Stat label={t('dashboard.lowStock')} to="/inventory">
                  {n(d.lowStockCount)}
                </Stat>
                <Stat label={t('dashboard.expiringSoon')} to="/inventory">
                  {n(d.expiringSoonCount)}
                </Stat>
              </div>
            )}

            {d.role === 'superviser' && (
              <div className="stats">
                <Stat label={t('dashboard.openVisits')} to="/visits?status=open">
                  {n(d.openVisits)}
                </Stat>
                <Stat label={t('dashboard.visitsToday')} to="/visits">
                  {n(d.visitsToday)}
                </Stat>
                <Stat label={t('dashboard.ordersToday')} to="/orders">
                  {n(d.ordersToday)}
                </Stat>
                <Stat label={t('dashboard.activeEmployees')} to="/users">
                  {n(d.activeEmployees)}
                </Stat>
                <Stat label={t('dashboard.activeMarkets')} to="/markets">
                  {n(d.activeMarkets)}
                </Stat>
                <Stat label={t('dashboard.liveLocations')} to="/locations">
                  {n(d.liveLocations)}
                </Stat>
              </div>
            )}

            {d.role === 'ceo' && (
              <div className="stats">
                <Stat label={t('dashboard.salesToday')} to="/reports">
                  {c(d.salesTodayCentimes)}
                </Stat>
                <Stat label={t('dashboard.paymentsToday')} to="/payments">
                  {c(d.paymentsTodayCentimes)}
                </Stat>
                <Stat label={t('dashboard.debtTotal')} to="/debts">
                  {c(d.debtTotalCentimes)}
                </Stat>
                <Stat label={t('dashboard.ordersToday')} to="/orders">
                  {n(d.ordersToday)}
                </Stat>
                <Stat label={t('dashboard.ordersSubmitted')} to="/orders?status=submitted">
                  {n(d.ordersSubmitted)}
                </Stat>
                <Stat label={t('dashboard.ordersApproved')} to="/orders?status=approved">
                  {n(d.ordersApproved)}
                </Stat>
                <Stat label={t('dashboard.ordersPrepared')} to="/orders?status=prepared">
                  {n(d.ordersPrepared)}
                </Stat>
                <Stat label={t('dashboard.openVisits')} to="/visits?status=open">
                  {n(d.openVisits)}
                </Stat>
                <Stat label={t('dashboard.visitsToday')} to="/visits">
                  {n(d.visitsToday)}
                </Stat>
                <Stat label={t('dashboard.activeEmployees')} to="/users">
                  {n(d.activeEmployees)}
                </Stat>
                <Stat label={t('dashboard.liveLocations')} to="/locations">
                  {n(d.liveLocations)}
                </Stat>
                <Stat label={t('dashboard.lowStock')} to="/inventory">
                  {n(d.lowStockCount)}
                </Stat>
                <Stat label={t('dashboard.expiringSoon')} to="/inventory">
                  {n(d.expiringSoonCount)}
                </Stat>
              </div>
            )}
          </>
        )}
      </Async>

      {favorites.length > 0 && (
        <Section title={t('nav.favorites')}>
          <ul className="link-list">
            {favorites.map((s) => (
              <li key={s.key}>
                <Link to={s.path}>{t(`nav.${s.key}`)}</Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}
