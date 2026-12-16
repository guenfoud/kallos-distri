import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { del, get, isApiError, patch, post } from '../api';
import { useMe } from '../auth';
import { ImageInput, Thumb } from '../components/Pickers';
import { Async, Badge, Empty, ErrorMessage, Field, Loading, Money, PageHeader, Pager, Section, SubmitBar, TableWrap } from '../components/ui';
import { fmtDate, fmtDateTime, fmtInt } from '../lib/format';
import { useAsync, useDebounced, useFilters } from '../lib/hooks';
import { centimesToInput, parseDA } from '../lib/money';
import { can } from '../permissions';
import type { Batch, Category, Page, PriceHistoryRow, Product } from '../types';

const FILTERS = ['search', 'categoryId', 'inactive'] as const;

export default function ProductsList() {
  const { t } = useTranslation();
  const me = useMe();
  const { values, page, set } = useFilters(FILTERS);
  const [search, setSearch] = useState(values.search);
  const debounced = useDebounced(search);
  useEffect(() => {
    if (debounced !== values.search) set({ search: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  const writer = can(me.role, 'products.write');
  const stock = can(me.role, 'products.readStock');
  const categories = useAsync((signal) => get<{ items: Category[] }>('/categories', undefined, signal), []);
  const state = useAsync(
    (signal) =>
      get<Page<Product>>(
        '/products',
        { search: values.search, categoryId: values.categoryId, includeInactive: values.inactive === '1' ? 'true' : undefined, page, pageSize: 50 },
        signal,
      ),
    [values.search, values.categoryId, values.inactive, page],
  );

  return (
    <>
      <PageHeader
        title={t('nav.products')}
        actions={
          writer && (
            <>
              <Link className="btn btn-primary" to="/products/new">
                {t('products.new')}
              </Link>
              <Link className="btn" to="/products/categories">
                {t('categories.title')}
              </Link>
            </>
          )
        }
      />
      <div className="filters">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('products.searchPlaceholder')}
          aria-label={t('common.search')}
        />
        <select value={values.categoryId} onChange={(e) => set({ categoryId: e.target.value })} aria-label={t('products.category')}>
          <option value="">{t('products.anyCategory')}</option>
          {categories.data?.items.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {writer && (
          <label className="check">
            <input type="checkbox" checked={values.inactive === '1'} onChange={(e) => set({ inactive: e.target.checked ? '1' : '' })} />
            {t('products.includeInactive')}
          </label>
        )}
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
                      <th aria-label={t('common.photo')} />
                      <th>{t('products.name')}</th>
                      <th>{t('products.brand')}</th>
                      <th>{t('products.category')}</th>
                      <th>{t('products.size')}</th>
                      <th className="num">{t('products.price')}</th>
                      {stock && <th className="num">{t('products.stock')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Thumb path={p.imagePath} alt="" />
                        </td>
                        <td>
                          <Link to={`/products/${p.id}`}>{p.name}</Link>
                          {!p.isActive && (
                            <>
                              {' '}
                              <Badge>{t('products.inactive')}</Badge>
                            </>
                          )}
                        </td>
                        <td>{p.brand ?? '—'}</td>
                        <td>{p.category?.name ?? '—'}</td>
                        <td>{p.sizeWeight ?? '—'}</td>
                        <td className="num">
                          <Money c={p.basePriceCentimes} />
                        </td>
                        {stock && (
                          <td className="num">
                            {fmtInt(p.stock?.qtyOnHand ?? 0)}
                            {p.stock?.lowStock && (
                              <>
                                {' '}
                                <Badge tone="warn">{t('inventory.low')}</Badge>
                              </>
                            )}
                          </td>
                        )}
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

export function ProductDetail() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const product = useAsync((signal) => get<Product>(`/products/${id}`, undefined, signal), [id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const writer = can(me.role, 'products.write');

  const remove = async (p: Product) => {
    if (!window.confirm(t('products.confirmDelete', { name: p.name }))) return;
    setBusy(true);
    setError(null);
    try {
      await del(`/products/${p.id}`);
      navigate('/products', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const deactivate = async (p: Product, isActive: boolean) => {
    setBusy(true);
    setError(null);
    try {
      product.setData(await patch<Product>(`/products/${p.id}`, { isActive }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Async state={product}>
      {(p) => (
        <>
          <PageHeader
            title={p.name}
            back={
              <Link to="/products" className="back">
                ← {t('nav.products')}
              </Link>
            }
            actions={
              writer && (
                <>
                  <Link className="btn" to={`/products/${p.id}/edit`}>
                    {t('common.edit')}
                  </Link>
                  <button type="button" className="btn" disabled={busy} onClick={() => void deactivate(p, !p.isActive)}>
                    {p.isActive ? t('products.deactivate') : t('products.activate')}
                  </button>
                  <button type="button" className="btn btn-danger-outline" disabled={busy} onClick={() => void remove(p)}>
                    {t('common.delete')}
                  </button>
                </>
              )
            }
          />
          <ErrorMessage error={error}>
            {isApiError(error, 'PRODUCT_HAS_HISTORY') && <p className="small">{t('products.deactivateInstead')}</p>}
          </ErrorMessage>
          <Section title={t('products.details')}>
            <div className="split">
              <dl className="details">
                <dt>{t('products.status')}</dt>
                <dd>{p.isActive ? <Badge tone="ok">{t('products.active')}</Badge> : <Badge>{t('products.inactive')}</Badge>}</dd>
                <dt>{t('products.brand')}</dt>
                <dd>{p.brand ?? '—'}</dd>
                <dt>{t('products.category')}</dt>
                <dd>{p.category?.name ?? '—'}</dd>
                <dt>{t('products.size')}</dt>
                <dd>{p.sizeWeight ?? '—'}</dd>
                <dt>{t('products.origin')}</dt>
                <dd>{p.countryOfOrigin ?? '—'}</dd>
                <dt>{t('products.price')}</dt>
                <dd>
                  <Money c={p.basePriceCentimes} strong />
                </dd>
                {p.stock && (
                  <>
                    <dt>{t('products.stock')}</dt>
                    <dd>
                      {fmtInt(p.stock.qtyOnHand)} {p.stock.lowStock && <Badge tone="warn">{t('inventory.low')}</Badge>}
                    </dd>
                    <dt>{t('products.lowStockThreshold')}</dt>
                    <dd>{p.lowStockThreshold ?? '—'}</dd>
                  </>
                )}
                <dt>{t('products.description')}</dt>
                <dd className="pre">{p.description ?? '—'}</dd>
              </dl>
              {writer ? (
                <PhotoEditor product={p} onSaved={(np) => product.setData(np)} />
              ) : (
                p.imagePath && <Thumb path={p.imagePath} alt={p.name} />
              )}
            </div>
          </Section>
          {can(me.role, 'prices.manage') && <BasePriceForm product={p} onSaved={(np) => product.setData(np)} />}
          {can(me.role, 'prices.readHistory') && <PriceHistory productId={p.id} key={`${p.id}-${p.basePriceCentimes}`} />}
          {can(me.role, 'inventory.read') && <Batches productId={p.id} canWrite={can(me.role, 'inventory.write')} />}
        </>
      )}
    </Async>
  );
}

function PhotoEditor({ product, onSaved }: { product: Product; onSaved: (p: Product) => void }) {
  const { t } = useTranslation();
  const [error, setError] = useState<unknown>(null);
  const save = async (path: string | null) => {
    setError(null);
    try {
      onSaved(await patch<Product>(`/products/${product.id}`, { imagePath: path }));
    } catch (err) {
      setError(err);
    }
  };
  return (
    <div>
      <h3>{t('common.photo')}</h3>
      <ImageInput value={product.imagePath} onChange={(p) => void save(p)} label={product.name} />
      <ErrorMessage error={error} />
    </div>
  );
}

function BasePriceForm({ product, onSaved }: { product: Product; onSaved: (p: Product) => void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(centimesToInput(product.basePriceCentimes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [invalid, setInvalid] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const c = parseDA(value);
    setInvalid(c === null);
    if (c === null) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await patch<Product>(`/products/${product.id}/price`, { basePriceCentimes: c }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={t('prices.changeBase')}>
      <form className="inline-form" onSubmit={submit}>
        <Field label={t('prices.newBaseDA')} hint={invalid ? t('errors.invalidAmount') : t('prices.historyNote')}>
          {(id) => <input id={id} inputMode="decimal" dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} required />}
        </Field>
        <button type="submit" className="btn btn-primary" disabled={busy || parseDA(value) === product.basePriceCentimes}>
          {t('common.save')}
        </button>
      </form>
      <ErrorMessage error={error} />
    </Section>
  );
}

function PriceHistory({ productId }: { productId: string }) {
  const { t } = useTranslation();
  const history = useAsync((signal) => get<{ items: PriceHistoryRow[] }>(`/products/${productId}/price-history`, undefined, signal), [productId]);
  return (
    <Section title={t('prices.history')}>
      <Async state={history}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty />
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>{t('common.date')}</th>
                    <th>{t('prices.scope')}</th>
                    <th className="num">{t('prices.old')}</th>
                    <th className="num">{t('prices.new')}</th>
                    <th>{t('common.by')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((h) => (
                    <tr key={h.id}>
                      <td>{fmtDateTime(h.createdAt)}</td>
                      <td>{h.marketId ? <Link to={`/markets/${h.marketId}`}>{t('prices.marketScope')}</Link> : t('prices.baseScope')}</td>
                      <td className="num">
                        <Money c={h.oldPriceCentimes} />
                      </td>
                      <td className="num">{h.newPriceCentimes === null ? t('prices.removed') : <Money c={h.newPriceCentimes} />}</td>
                      <td>{h.user.displayName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )
        }
      </Async>
    </Section>
  );
}

function Batches({ productId, canWrite }: { productId: string; canWrite: boolean }) {
  const { t } = useTranslation();
  const batches = useAsync(
    (signal) => get<{ items: (Batch & { qtyOnHand: number })[] }>(`/products/${productId}/batches`, undefined, signal),
    [productId],
  );
  const [expiryDate, setExpiryDate] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post(`/products/${productId}/batches`, { expiryDate, code });
      setExpiryDate('');
      setCode('');
      batches.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section
      title={t('batches.title')}
      actions={
        canWrite && (
          <Link className="btn btn-small" to={`/inventory/movements/new?productId=${productId}`}>
            {t('inventory.newMovement')}
          </Link>
        )
      }
    >
      <Async state={batches}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty>{t('batches.none')}</Empty>
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>{t('batches.code')}</th>
                    <th>{t('batches.expiry')}</th>
                    <th className="num">{t('products.stock')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((b) => (
                    <tr key={b.id}>
                      <td>{b.code ?? '—'}</td>
                      <td>{fmtDate(b.expiryDate)}</td>
                      <td className="num">{fmtInt(b.qtyOnHand)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )
        }
      </Async>
      {canWrite && (
        <form className="inline-form" onSubmit={add}>
          <Field label={t('batches.expiry')} required>
            {(id) => <input id={id} type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} required />}
          </Field>
          <Field label={t('batches.code')}>
            {(id) => <input id={id} value={code} onChange={(e) => setCode(e.target.value)} maxLength={60} />}
          </Field>
          <button type="submit" className="btn" disabled={busy || !expiryDate}>
            {t('batches.add')}
          </button>
        </form>
      )}
      <ErrorMessage error={error} />
    </Section>
  );
}

interface ProductFormState {
  name: string;
  categoryId: string;
  brand: string;
  description: string;
  sizeWeight: string;
  countryOfOrigin: string;
  price: string;
  lowStockThreshold: string;
  imagePath: string | null;
  isActive: boolean;
}

export function ProductForm() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const editing = !!id;
  const existing = useAsync((signal) => (id ? get<Product>(`/products/${id}`, undefined, signal) : Promise.resolve(null)), [id]);
  const categories = useAsync((signal) => get<{ items: Category[] }>('/categories', undefined, signal), []);
  const [form, setForm] = useState<ProductFormState>({
    name: '',
    categoryId: '',
    brand: '',
    description: '',
    sizeWeight: '',
    countryOfOrigin: '',
    price: '',
    lowStockThreshold: '',
    imagePath: null,
    isActive: true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [invalid, setInvalid] = useState<string | null>(null);

  useEffect(() => {
    const p = existing.data;
    if (p)
      setForm({
        name: p.name,
        categoryId: p.categoryId ?? '',
        brand: p.brand ?? '',
        description: p.description ?? '',
        sizeWeight: p.sizeWeight ?? '',
        countryOfOrigin: p.countryOfOrigin ?? '',
        price: centimesToInput(p.basePriceCentimes),
        lowStockThreshold: p.lowStockThreshold == null ? '' : String(p.lowStockThreshold),
        imagePath: p.imagePath,
        isActive: p.isActive,
      });
  }, [existing.data]);

  if (editing && !existing.data) return existing.error ? <ErrorMessage error={existing.error} /> : <Loading />;

  const set = <K extends keyof ProductFormState>(k: K, v: ProductFormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const price = parseDA(form.price);
    if (price === null) {
      setInvalid(t('errors.invalidAmount'));
      return;
    }
    const threshold = form.lowStockThreshold.trim() === '' ? null : Number(form.lowStockThreshold);
    if (threshold !== null && (!Number.isInteger(threshold) || threshold < 0)) {
      setInvalid(t('products.thresholdInvalid'));
      return;
    }
    setInvalid(null);
    const body = {
      name: form.name,
      categoryId: form.categoryId || null,
      brand: form.brand,
      description: form.description,
      sizeWeight: form.sizeWeight,
      countryOfOrigin: form.countryOfOrigin,
      basePriceCentimes: price,
      lowStockThreshold: threshold,
      imagePath: form.imagePath,
      isActive: form.isActive,
    };
    setBusy(true);
    setError(null);
    try {
      const saved = editing ? await patch<Product>(`/products/${id}`, body) : await post<Product>('/products', body);
      navigate(`/products/${saved.id}`, { replace: !editing });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={editing ? t('products.edit') : t('products.new')}
        back={
          <Link to={editing ? `/products/${id}` : '/products'} className="back">
            ← {t('common.back')}
          </Link>
        }
      />
      <form className="card form" onSubmit={submit}>
        <Field label={t('products.name')} required>
          {(fid) => <input id={fid} value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={160} required />}
        </Field>
        <div className="grid-2">
          <Field label={t('products.category')}>
            {(fid) => (
              <select id={fid} value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
                <option value="">—</option>
                {categories.data?.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t('products.brand')}>
            {(fid) => <input id={fid} value={form.brand} onChange={(e) => set('brand', e.target.value)} maxLength={120} />}
          </Field>
          <Field label={t('products.size')}>
            {(fid) => <input id={fid} value={form.sizeWeight} onChange={(e) => set('sizeWeight', e.target.value)} maxLength={60} />}
          </Field>
          <Field label={t('products.origin')}>
            {(fid) => <input id={fid} value={form.countryOfOrigin} onChange={(e) => set('countryOfOrigin', e.target.value)} maxLength={80} />}
          </Field>
          <Field label={t('products.priceDA')} required hint={editing ? t('prices.historyNote') : undefined}>
            {(fid) => <input id={fid} inputMode="decimal" dir="ltr" value={form.price} onChange={(e) => set('price', e.target.value)} required />}
          </Field>
          <Field label={t('products.lowStockThreshold')}>
            {(fid) => (
              <input id={fid} type="number" min={0} step={1} value={form.lowStockThreshold} onChange={(e) => set('lowStockThreshold', e.target.value)} />
            )}
          </Field>
        </div>
        <Field label={t('products.description')}>
          {(fid) => <textarea id={fid} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={4000} rows={4} />}
        </Field>
        <Field label={t('common.photo')}>{(fid) => <ImageInput id={fid} value={form.imagePath} onChange={(p) => set('imagePath', p)} />}</Field>
        <label className="check">
          <input type="checkbox" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} />
          {t('products.active')}
        </label>
        {invalid && (
          <div className="alert alert-error" role="alert">
            {invalid}
          </div>
        )}
        <ErrorMessage error={error} />
        <SubmitBar busy={busy} label={editing ? t('common.save') : t('products.create')} />
      </form>
    </>
  );
}

export function Categories() {
  const { t } = useTranslation();
  const categories = useAsync((signal) => get<{ items: Category[] }>('/categories', undefined, signal), []);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<Category | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      categories.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader
        title={t('categories.title')}
        back={
          <Link to="/products" className="back">
            ← {t('nav.products')}
          </Link>
        }
      />
      <Section title={t('categories.add')}>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await post('/categories', { name });
              setName('');
            });
          }}
        >
          <Field label={t('categories.name')} required>
            {(id) => <input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />}
          </Field>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
            {t('common.add')}
          </button>
        </form>
      </Section>
      <ErrorMessage error={error} />
      <Async state={categories}>
        {(data) =>
          data.items.length === 0 ? (
            <Empty />
          ) : (
            <TableWrap>
              <table>
                <tbody>
                  {data.items.map((c) => (
                    <tr key={c.id}>
                      <td>
                        {editing?.id === c.id ? (
                          <form
                            className="inline-form"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void run(async () => {
                                await patch(`/categories/${c.id}`, { name: editing.name });
                                setEditing(null);
                              });
                            }}
                          >
                            <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} aria-label={t('categories.name')} maxLength={80} required />
                            <button type="submit" className="btn btn-small btn-primary" disabled={busy}>
                              {t('common.save')}
                            </button>
                            <button type="button" className="btn btn-small" onClick={() => setEditing(null)}>
                              {t('common.cancel')}
                            </button>
                          </form>
                        ) : (
                          c.name
                        )}
                      </td>
                      <td className="actions-cell">
                        {editing?.id !== c.id && (
                          <>
                            <button type="button" className="btn btn-small" onClick={() => setEditing(c)}>
                              {t('common.rename')}
                            </button>
                            <button
                              type="button"
                              className="btn btn-small btn-danger-outline"
                              disabled={busy}
                              onClick={() => {
                                if (window.confirm(t('categories.confirmDelete', { name: c.name }))) void run(() => del(`/categories/${c.id}`));
                              }}
                            >
                              {t('common.delete')}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )
        }
      </Async>
    </>
  );
}
