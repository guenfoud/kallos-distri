/**
 * Fetch client for the Kallos Distri API.
 *
 * - Base: VITE_API_BASE (absolute origin, e.g. https://kallos-api.onrender.com) in
 *   production; empty in development, where Vite proxies /api and /uploads to :4000.
 * - Tokens: localStorage `sgdl_access` / `sgdl_refresh` (Bearer).
 * - A 401 triggers ONE refresh (single-flight across concurrent requests and tabs)
 *   and one replay of the request. A failed refresh ends the session.
 * - Errors: ApiError{status, code, details}; codes are the server's stable strings,
 *   translated by the UI (errors.* in locales).
 */
import type { SessionPayload, TokenPayload, UploadResult } from './types';

const RAW_BASE = (import.meta.env.VITE_API_BASE ?? '').trim().replace(/\/+$/, '');
if (RAW_BASE && !/^https?:\/\/[^/]+$/i.test(RAW_BASE)) {
  // An origin only: "https://host[:port]" — paths would break /uploads URLs.
  console.error('VITE_API_BASE must be an absolute origin such as https://api.example.com');
}
export const API_ORIGIN = RAW_BASE;
export const API_ROOT = `${RAW_BASE}/api/v1`;

const ACCESS_KEY = 'sgdl_access';
const REFRESH_KEY = 'sgdl_refresh';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message?: string, details?: unknown) {
    super(message ?? code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isApiError(e: unknown, code?: string): e is ApiError {
  return e instanceof ApiError && (code === undefined || e.code === code);
}

// ── token storage ───────────────────────────────────────────────────────────

export const tokens = {
  get access(): string | null {
    return localStorage.getItem(ACCESS_KEY);
  },
  get refresh(): string | null {
    return localStorage.getItem(REFRESH_KEY);
  },
  set(access: string, refresh: string) {
    localStorage.setItem(ACCESS_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
  },
  keys: { access: ACCESS_KEY, refresh: REFRESH_KEY },
};

// ── auth events (session refreshed / expired / gate) ────────────────────────

export type AuthEvent =
  | { type: 'refreshed'; session: SessionPayload }
  | { type: 'expired' }
  | { type: 'gate'; code: 'MUST_CHANGE_PASSWORD' | 'LEGAL_ACCEPTANCE_REQUIRED' };

type Listener = (e: AuthEvent) => void;
const listeners = new Set<Listener>();
export function onAuthEvent(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
function emit(e: AuthEvent) {
  for (const l of listeners) l(e);
}

// ── refresh (single flight) ─────────────────────────────────────────────────

let refreshing: Promise<boolean> | null = null;

async function doRefresh(): Promise<boolean> {
  const used = tokens.refresh;
  if (!used) return false;
  let res: Response;
  try {
    res = await fetch(`${API_ROOT}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: used }),
      credentials: 'omit',
    });
  } catch {
    return false; // offline: keep the tokens, the request fails with NETWORK_ERROR
  }
  if (res.ok) {
    const data = (await res.json()) as TokenPayload;
    tokens.set(data.accessToken, data.refreshToken);
    const { accessToken: _a, refreshToken: _r, expiresIn: _e, ...session } = data;
    emit({ type: 'refreshed', session });
    return true;
  }
  // Another tab rotated the token first: it stored the new pair in localStorage.
  if (tokens.refresh && tokens.refresh !== used) return true;
  const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (body?.error?.code === 'REFRESH_RACE') {
    // Wait briefly for the winning tab to store its tokens.
    await new Promise((r) => setTimeout(r, 400));
    if (tokens.refresh && tokens.refresh !== used) return true;
  }
  tokens.clear();
  emit({ type: 'expired' });
  return false;
}

export function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = doRefresh().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

// ── request ─────────────────────────────────────────────────────────────────

type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, QueryValue>;
  signal?: AbortSignal;
  /** Skip the automatic refresh-and-retry (used by the auth endpoints). */
  noRefresh?: boolean;
}

export function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

async function toApiError(res: Response): Promise<ApiError> {
  let body: { error?: { code?: string; message?: string; details?: unknown } } | null = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON (proxy error page, etc.) */
  }
  const code = body?.error?.code ?? (res.status >= 500 ? 'INTERNAL' : `HTTP_${res.status}`);
  return new ApiError(res.status, code, body?.error?.message, body?.error?.details);
}

const RETRYABLE_401 = new Set(['TOKEN_EXPIRED', 'INVALID_TOKEN', 'TOKEN_REVOKED', 'UNAUTHENTICATED']);

async function send(path: string, opts: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const access = tokens.access;
  if (access) headers.Authorization = `Bearer ${access}`;
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) {
    body = opts.body;
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  try {
    return await fetch(`${API_ROOT}${path}${buildQuery(opts.query)}`, {
      method: opts.method ?? (body ? 'POST' : 'GET'),
      headers,
      body,
      signal: opts.signal,
      credentials: 'omit',
      cache: 'no-store',
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK_ERROR', 'Network error');
  }
}

/** Raw response (for downloads); throws ApiError on failure. */
export async function apiRaw(path: string, opts: RequestOptions = {}): Promise<Response> {
  let res = await send(path, opts);
  if (res.status === 401 && !opts.noRefresh && tokens.refresh) {
    const err = await toApiError(res.clone());
    if (RETRYABLE_401.has(err.code) && (await refreshSession())) res = await send(path, opts);
  }
  if (!res.ok) {
    const err = await toApiError(res);
    if (err.status === 403 && (err.code === 'MUST_CHANGE_PASSWORD' || err.code === 'LEGAL_ACCEPTANCE_REQUIRED')) {
      emit({ type: 'gate', code: err.code });
    }
    throw err;
  }
  return res;
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await apiRaw(path, opts);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const get = <T>(path: string, query?: RequestOptions['query'], signal?: AbortSignal) =>
  api<T>(path, { query, signal });
export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body ?? {} });
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: 'PATCH', body });
export const put = <T>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const del = <T = void>(path: string) => api<T>(path, { method: 'DELETE' });

// ── auth helpers ────────────────────────────────────────────────────────────

export async function login(loginOrPhone: string, password: string): Promise<SessionPayload> {
  const data = await api<TokenPayload>('/auth/login', {
    method: 'POST',
    body: { login: loginOrPhone, password },
    noRefresh: true,
  });
  tokens.set(data.accessToken, data.refreshToken);
  const { accessToken: _a, refreshToken: _r, expiresIn: _e, ...session } = data;
  return session;
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<SessionPayload> {
  const data = await api<TokenPayload>('/auth/change-password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  });
  tokens.set(data.accessToken, data.refreshToken);
  const { accessToken: _a, refreshToken: _r, expiresIn: _e, ...session } = data;
  return session;
}

export async function logout(): Promise<void> {
  const refreshToken = tokens.refresh ?? undefined;
  try {
    await api('/auth/logout', { method: 'POST', body: refreshToken ? { refreshToken } : {}, noRefresh: true });
  } catch {
    /* the local session ends regardless */
  } finally {
    tokens.clear();
  }
}

// ── files ───────────────────────────────────────────────────────────────────

/**
 * URL for an authenticated image (`/uploads/files/<uuid>.<ext>` paths from the API),
 * usable in <img src>. The access token goes in ?access_token= because <img> cannot
 * send headers; the server redacts it from logs and the page sends no Referer.
 */
export function fileUrl(path: string | null | undefined): string | undefined {
  if (!path || !/^\/uploads\/files\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(path)) return undefined;
  const token = tokens.access;
  return `${API_ORIGIN}${path}${token ? `?access_token=${encodeURIComponent(token)}` : ''}`;
}

export async function uploadImage(file: File): Promise<UploadResult> {
  const form = new FormData();
  form.append('file', file);
  return api<UploadResult>('/uploads/image', { method: 'POST', body: form });
}

/** Downloads an authenticated file (report exports) and hands it to the browser. */
export async function downloadFile(path: string, query: RequestOptions['query'], fallbackName: string): Promise<void> {
  const res = await apiRaw(path, { query });
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = match?.[1] ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
