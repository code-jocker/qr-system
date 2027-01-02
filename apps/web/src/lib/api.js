import { store } from './store.js';

export class ApiError extends Error {
  constructor(message, status = 0, code = 'REQUEST_FAILED', details = undefined) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

function buildQuery(query) {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.append(key, String(value));
  }
  const str = params.toString();
  return str ? `?${str}` : '';
}

export async function api(path, { method = 'GET', body, query, formData, headers = {}, signal, auth = true, raw = false } = {}) {
  const url = `${API_BASE_URL}/api${path}${buildQuery(query)}`;
  const finalHeaders = { Accept: 'application/json', ...headers };
  if (auth && store.token) finalHeaders.Authorization = `Bearer ${store.token}`;
  if (auth && store.branchId && store.scope === 'staff') finalHeaders['x-branch-id'] = store.branchId;
  let payload;
  if (formData) {
    payload = formData;
  } else if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, { method, headers: finalHeaders, body: payload, signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('Cannot reach the server. Check your internet connection and that the API is running.', 0, 'NETWORK_ERROR');
  }

  if (raw) {
    if (!response.ok) throw new ApiError('Request failed', response.status, 'REQUEST_FAILED');
    return response;
  }

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const error = data?.error || {};
    const apiError = new ApiError(error.message || `Request failed (${response.status})`, response.status, error.code || 'REQUEST_FAILED', error.details);
    if (response.status === 401 && auth && store.token && !path.startsWith('/public/')) {
      store.clear();
      window.dispatchEvent(new CustomEvent('rf:unauthorized'));
    }
    throw apiError;
  }

  return data;
}

api.get = (path, query, opts = {}) => api(path, { ...opts, method: 'GET', query });
api.post = (path, body, opts = {}) => api(path, { ...opts, method: 'POST', body });
api.patch = (path, body, opts = {}) => api(path, { ...opts, method: 'PATCH', body });
api.del = (path, opts = {}) => api(path, { ...opts, method: 'DELETE' });
api.upload = (path, formData, opts = {}) => api(path, { ...opts, method: 'POST', formData });

export function errorMessage(err) {
  if (err instanceof ApiError) return err.message;
  if (err?.message) return err.message;
  return 'Something went wrong. Please try again.';
}
