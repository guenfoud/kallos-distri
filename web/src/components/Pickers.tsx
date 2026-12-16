import { useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { fileUrl, get, uploadImage } from '../api';
import { useAsync, useDebounced } from '../lib/hooks';
import type { Market, Page, Product } from '../types';
import { ErrorMessage, Money } from './ui';

/** Search-and-pick for markets (only markets the caller may see). */
export function MarketPicker({
  value,
  onChange,
  id,
  disabled,
}: {
  value: Pick<Market, 'id' | 'name' | 'municipality' | 'wilaya'> | null;
  onChange: (m: Market | null) => void;
  id?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim());
  const results = useAsync(
    (signal) => (value ? Promise.resolve(null) : get<Page<Market>>('/markets', { search: dq, pageSize: 20 }, signal)),
    [dq, !!value],
  );
  if (value) {
    return (
      <div className="picked">
        <span>
          <strong>{value.name}</strong>
          {(value.municipality || value.wilaya) && (
            <span className="muted"> · {[value.municipality, value.wilaya].filter(Boolean).join(', ')}</span>
          )}
        </span>
        {!disabled && (
          <button type="button" className="btn btn-small" onClick={() => onChange(null)}>
            {t('common.change')}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="picker">
      <input id={id} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('markets.searchPlaceholder')} />
      <ErrorMessage error={results.error} />
      <ul className="picker-results">
        {results.data?.items.map((m) => (
          <li key={m.id}>
            <button type="button" onClick={() => onChange(m)}>
              <strong>{m.name}</strong>
              <span className="muted"> {[m.municipality, m.wilaya].filter(Boolean).join(', ')}</span>
            </button>
          </li>
        ))}
        {results.data && results.data.items.length === 0 && <li className="muted">{t('common.noResults')}</li>}
      </ul>
    </div>
  );
}

/** Product search for the order cart; prices resolved for the market when given. */
export function ProductPicker({
  marketId,
  exclude,
  onPick,
}: {
  marketId?: string;
  exclude: Set<string>;
  onPick: (p: Product) => void;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim());
  const results = useAsync(
    (signal) => get<Page<Product>>('/products', { search: dq, marketId, pageSize: 30 }, signal),
    [dq, marketId],
  );
  return (
    <div className="picker">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('products.searchPlaceholder')} aria-label={t('products.searchPlaceholder')} />
      <ErrorMessage error={results.error} />
      <ul className="picker-results">
        {results.data?.items
          .filter((p) => !exclude.has(p.id))
          .map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p)}>
                <span>
                  <strong>{p.name}</strong>
                  {p.brand && <span className="muted"> · {p.brand}</span>}
                  {p.sizeWeight && <span className="muted"> · {p.sizeWeight}</span>}
                </span>
                <Money c={p.effectivePriceCentimes ?? p.basePriceCentimes} />
              </button>
            </li>
          ))}
        {results.data && results.data.items.length === 0 && <li className="muted">{t('common.noResults')}</li>}
      </ul>
    </div>
  );
}

const MAX_UPLOAD = 5 * 1024 * 1024;

/** Uploads one image (jpg/png/webp, ≤5 MB) and reports its server path. */
export function ImageInput({
  value,
  onChange,
  label,
  id,
}: {
  value: string | null;
  onChange: (path: string | null) => void;
  label?: string;
  id?: string;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setLocalError(null);
    if (file.size > MAX_UPLOAD) {
      setLocalError(t('errors.FILE_TOO_LARGE'));
      return;
    }
    setBusy(true);
    try {
      const res = await uploadImage(file);
      onChange(res.path);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const src = fileUrl(value);
  return (
    <div className="image-input">
      {src && <img src={src} alt={label ?? ''} className="thumb-large" />}
      <div className="row">
        <input
          id={id}
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => void pick(e)}
          disabled={busy}
          aria-label={label ?? t('common.photo')}
        />
        {busy && <span className="muted small">{t('common.uploading')}</span>}
        {value && (
          <button type="button" className="btn btn-small" onClick={() => onChange(null)}>
            {t('common.removePhoto')}
          </button>
        )}
      </div>
      {localError && (
        <div className="alert alert-error" role="alert">
          {localError}
        </div>
      )}
      <ErrorMessage error={error} />
    </div>
  );
}

export function Thumb({ path, alt }: { path: string | null | undefined; alt: string }) {
  const src = fileUrl(path);
  if (!src) return <span className="thumb thumb-empty" aria-hidden="true" />;
  return <img className="thumb" src={src} alt={alt} loading="lazy" />;
}
