/**
 * Create / edit a market on its own page. Likely duplicates (same phone, similar
 * name, or within 50 m) come back as 409 DUPLICATE_WARNING; the person reviews
 * them and may save anyway (confirmDuplicate). Creation is idempotent (clientUuid).
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { get, isApiError, patch, post } from '../api';
import { useMe } from '../auth';
import { ErrorMessage, Field, Loading, PageHeader, SubmitBar } from '../components/ui';
import { useAsync, useClientUuid } from '../lib/hooks';
import { can } from '../permissions';
import type { DuplicateCandidate, Market } from '../types';

interface FormState {
  name: string;
  ownerName: string;
  phone: string;
  address: string;
  wilaya: string;
  municipality: string;
  lat: string;
  lng: string;
  responsibleEmployeeId: string;
}

const EMPTY: FormState = { name: '', ownerName: '', phone: '', address: '', wilaya: '', municipality: '', lat: '', lng: '', responsibleEmployeeId: '' };

function toForm(m: Market): FormState {
  return {
    name: m.name,
    ownerName: m.ownerName ?? '',
    phone: m.phone ?? '',
    address: m.address ?? '',
    wilaya: m.wilaya ?? '',
    municipality: m.municipality ?? '',
    lat: m.lat === null ? '' : String(m.lat),
    lng: m.lng === null ? '' : String(m.lng),
    responsibleEmployeeId: m.responsibleEmployeeId ?? '',
  };
}

export default function MarketForm() {
  const { t } = useTranslation();
  const { id } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const clientUuid = useClientUuid();
  const editing = !!id;
  const [form, setForm] = useState<FormState>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [coordError, setCoordError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[] | null>(null);
  const [locating, setLocating] = useState(false);

  const existing = useAsync((signal) => (id ? get<Market>(`/markets/${id}`, undefined, signal) : Promise.resolve(null)), [id]);
  useEffect(() => {
    if (existing.data) setForm(toForm(existing.data));
  }, [existing.data]);

  const isManager = can(me.role, 'markets.assign');
  const employees = useAsync(
    (signal) =>
      isManager && !editing
        ? get<{ items: { id: string; displayName: string }[] }>('/users/employees', undefined, signal)
        : Promise.resolve({ items: [] }),
    [isManager, editing],
  );

  const setField = (k: keyof FormState) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (k === 'name' || k === 'phone' || k === 'lat' || k === 'lng') setDuplicates(null);
  };

  const locateMe = () => {
    if (!navigator.geolocation) {
      setCoordError(t('markets.geoUnavailable'));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setForm((f) => ({ ...f, lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) }));
        setDuplicates(null);
      },
      () => {
        setLocating(false);
        setCoordError(t('markets.geoDenied'));
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  const submit = async (e: Pick<FormEvent, 'preventDefault'>, confirmDuplicate = false) => {
    e.preventDefault();
    setCoordError(null);
    const lat = form.lat.trim() === '' ? null : Number(form.lat.replace(',', '.'));
    const lng = form.lng.trim() === '' ? null : Number(form.lng.replace(',', '.'));
    if ((lat === null) !== (lng === null) || (lat !== null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) || (lng !== null && (!Number.isFinite(lng) || Math.abs(lng) > 180))) {
      setCoordError(t('markets.coordsInvalid'));
      return;
    }
    const body: Record<string, unknown> = {
      name: form.name,
      ownerName: form.ownerName,
      phone: form.phone,
      address: form.address,
      wilaya: form.wilaya,
      municipality: form.municipality,
      lat,
      lng,
      ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
    };
    if (!editing) {
      body.clientUuid = clientUuid;
      if (form.responsibleEmployeeId) body.responsibleEmployeeId = form.responsibleEmployeeId;
    }
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await patch<Market>(`/markets/${id}`, body);
        navigate(`/markets/${id}`);
      } else {
        const res = await post<{ market: Market; created: boolean }>('/markets', body);
        navigate(`/markets/${res.market.id}`, { replace: true });
      }
    } catch (err) {
      if (isApiError(err, 'DUPLICATE_WARNING')) {
        const d = err.details as { duplicates?: DuplicateCandidate[] } | undefined;
        setDuplicates(d?.duplicates ?? []);
      } else {
        setError(err);
      }
    } finally {
      setBusy(false);
    }
  };

  if (editing && existing.loading && !existing.data) return <Loading />;
  if (existing.error) return <ErrorMessage error={existing.error} />;

  return (
    <>
      <PageHeader
        title={editing ? t('markets.edit') : t('markets.new')}
        back={
          <Link to={editing ? `/markets/${id}` : '/markets'} className="back">
            ← {t('common.back')}
          </Link>
        }
      />
      <form className="card form" onSubmit={(e) => void submit(e)}>
        <Field label={t('markets.name')} required>
          {(fid) => <input id={fid} value={form.name} onChange={(e) => setField('name')(e.target.value)} minLength={2} maxLength={120} required />}
        </Field>
        <div className="grid-2">
          <Field label={t('markets.owner')}>
            {(fid) => <input id={fid} value={form.ownerName} onChange={(e) => setField('ownerName')(e.target.value)} maxLength={120} />}
          </Field>
          <Field label={t('markets.phone')}>
            {(fid) => (
              <input id={fid} type="tel" dir="ltr" value={form.phone} onChange={(e) => setField('phone')(e.target.value)} maxLength={32} />
            )}
          </Field>
        </div>
        <Field label={t('markets.address')}>
          {(fid) => <input id={fid} value={form.address} onChange={(e) => setField('address')(e.target.value)} maxLength={300} />}
        </Field>
        <div className="grid-2">
          <Field label={t('markets.wilaya')}>
            {(fid) => <input id={fid} value={form.wilaya} onChange={(e) => setField('wilaya')(e.target.value)} maxLength={80} />}
          </Field>
          <Field label={t('markets.municipality')}>
            {(fid) => <input id={fid} value={form.municipality} onChange={(e) => setField('municipality')(e.target.value)} maxLength={80} />}
          </Field>
        </div>
        <fieldset>
          <legend>{t('markets.location')}</legend>
          <div className="grid-2">
            <Field label={t('markets.lat')}>
              {(fid) => <input id={fid} inputMode="decimal" dir="ltr" value={form.lat} onChange={(e) => setField('lat')(e.target.value)} />}
            </Field>
            <Field label={t('markets.lng')}>
              {(fid) => <input id={fid} inputMode="decimal" dir="ltr" value={form.lng} onChange={(e) => setField('lng')(e.target.value)} />}
            </Field>
          </div>
          <button type="button" className="btn btn-small" onClick={locateMe} disabled={locating}>
            {locating ? t('markets.locating') : t('markets.useMyLocation')}
          </button>
          {coordError && (
            <div className="alert alert-error" role="alert">
              {coordError}
            </div>
          )}
        </fieldset>
        {!editing && isManager && (
          <Field label={t('markets.responsible')}>
            {(fid) => (
              <select id={fid} value={form.responsibleEmployeeId} onChange={(e) => setField('responsibleEmployeeId')(e.target.value)}>
                <option value="">{t('markets.noResponsible')}</option>
                {employees.data?.items.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {!editing && me.role === 'employee' && (
          <label className="check">
            <input
              type="checkbox"
              checked={form.responsibleEmployeeId === me.id}
              onChange={(e) => setField('responsibleEmployeeId')(e.target.checked ? me.id : '')}
            />
            {t('markets.assignToMe')}
          </label>
        )}

        {duplicates && (
          <div className="alert alert-warning" role="alert">
            <p>
              <strong>{t('markets.duplicateTitle')}</strong>
            </p>
            {duplicates.length === 0 ? (
              <p>{t('errors.DUPLICATE_WARNING')}</p>
            ) : (
              <ul>
                {duplicates.map((d) => (
                  <li key={d.id}>
                    <Link to={`/markets/${d.id}`} target="_blank" rel="noopener">
                      {d.name}
                    </Link>{' '}
                    <span className="muted">
                      {[d.municipality, d.wilaya].filter(Boolean).join(', ')} · {d.reasons.map((r) => t(`markets.dupReason.${r}`)).join(', ')}
                      {typeof d.distanceM === 'number' && ` · ${Math.round(d.distanceM)} m`}
                      {!d.isActive && ` · ${t('markets.archived')}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="btn" disabled={busy} onClick={(e) => void submit(e, true)}>
              {t('markets.saveAnyway')}
            </button>
          </div>
        )}
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={editing ? t('common.save') : t('markets.create')} />
      </form>
    </>
  );
}
