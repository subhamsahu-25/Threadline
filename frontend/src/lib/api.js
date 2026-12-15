const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const TOKEN_KEY = 'threadline.token';
export const REFRESH_KEY = 'threadline.refresh';
const SESSIONLESS_PATHS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/refresh',
  '/api/auth/verify-email',
  '/api/auth/verification/resend',
];
// Recipients open shared handovers with or without an account, so a rejection
// there must never bounce them to the sign-in page.
const PUBLIC_PATHS = ['/api/handovers/shared'];

let unauthorizedHandler = null;
// Mirror of the stored tokens. Safari private mode and blocked third-party
// storage make localStorage throw, and a token that only lived there would
// leave the session looking signed in while every request went out anonymous.
let memoryAccess = null;
let memoryRefresh = null;
let refreshPromise = null;

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'request_failed', details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

function readStored(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* the in-memory copy above still keeps this tab's session alive */
  }
}

export function getToken() {
  return readStored(TOKEN_KEY) || memoryAccess;
}

export function getRefreshToken() {
  return readStored(REFRESH_KEY) || memoryRefresh;
}

export function setToken(token) {
  memoryAccess = token || null;
  writeStored(TOKEN_KEY, token);
}

export function setRefreshToken(token) {
  memoryRefresh = token || null;
  writeStored(REFRESH_KEY, token);
}

export function setSessionTokens({ accessToken, refreshToken }) {
  setToken(accessToken);
  setRefreshToken(refreshToken);
}

export function clearSessionTokens() {
  setToken(null);
  setRefreshToken(null);
}

async function runRefresh() {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return { ok: false, rejected: true };

  let response;
  try {
    response = await fetch(`${API_BASE}/api/auth/refresh`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    return { ok: false, rejected: false };
  }

  let data = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (response.ok && data?.accessToken && data?.refreshToken) {
    setSessionTokens(data);
    return { ok: true, rejected: false, accessToken: data.accessToken };
  }

  const rejected = response.status === 400 || response.status === 401 || response.status === 403;
  if (rejected) clearSessionTokens();
  return { ok: false, rejected };
}

export function requestRefresh() {
  if (!refreshPromise) {
    refreshPromise = runRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export async function refreshAccessToken() {
  const result = await requestRefresh();
  return result.ok ? result.accessToken : null;
}

function expireSession() {
  clearSessionTokens();
  unauthorizedHandler?.();
  return new ApiError('Your session has expired. Sign in again.', {
    status: 401,
    code: 'session_expired',
  });
}

function parseBody(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function send(path, { method, baseHeaders, payload, signal, token }) {
  const finalHeaders = { ...baseHeaders };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  try {
    return await fetch(`${API_BASE}${path}`, {
      method,
      headers: finalHeaders,
      body: payload,
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError(
      'Cannot reach the Threadline API. Check that the backend is running and VITE_API_URL points to it.',
      { code: 'network_error' },
    );
  }
}

async function request(path, { method = 'GET', body, signal, headers = {} } = {}) {
  const baseHeaders = { Accept: 'application/json', ...headers };
  const sessionless = SESSIONLESS_PATHS.some((prefix) => path.startsWith(prefix));
  const isPublic = PUBLIC_PATHS.some((prefix) => path.startsWith(prefix));

  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) {
    baseHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let response = await send(path, {
    method,
    baseHeaders,
    payload,
    signal,
    token: sessionless ? null : getToken(),
  });

  if (response.status === 401 && !sessionless && !isPublic) {
    const refreshed = await requestRefresh();
    if (refreshed.ok) {
      response = await send(path, {
        method,
        baseHeaders,
        payload,
        signal,
        token: refreshed.accessToken,
      });
    } else if (refreshed.rejected) {
      throw expireSession();
    } else {
      throw new ApiError(
        'Cannot reach the Threadline API to renew your session. Check your connection and try again.',
        { code: 'network_error' },
      );
    }
  }

  const data = parseBody(await response.text());

  if (!response.ok) {
    const detail = data?.error || {};
    if (response.status === 401 && !sessionless && !isPublic) {
      clearSessionTokens();
      unauthorizedHandler?.();
    }
    throw new ApiError(detail.message || `Request failed with status ${response.status}`, {
      status: response.status,
      code: detail.code || 'request_failed',
      details: detail.details || null,
    });
  }

  return data;
}

export const api = {
  get: (path, options) => request(path, { ...options, method: 'GET' }),
  post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body }),
  del: (path, options) => request(path, { ...options, method: 'DELETE' }),
};

/**
 * Fetches a file with the same Authorization header as every other call, then
 * hands it to the browser as a download. A plain anchor cannot send the token
 * when the API lives on another origin (for example Vercel calling Render).
 */
export async function downloadFile(path, fallbackName = 'download') {
  const isPublic = PUBLIC_PATHS.some((prefix) => path.startsWith(prefix));

  const sendFile = (token) =>
    fetch(`${API_BASE}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

  let response;
  try {
    response = await sendFile(getToken());
  } catch {
    throw new ApiError('Cannot reach the Threadline API to download this file.', {
      code: 'network_error',
    });
  }

  if (response.status === 401 && !isPublic) {
    const refreshed = await requestRefresh();
    if (refreshed.ok) {
      try {
        response = await sendFile(refreshed.accessToken);
      } catch {
        throw new ApiError('Cannot reach the Threadline API to download this file.', {
          code: 'network_error',
        });
      }
    } else if (refreshed.rejected) {
      throw expireSession();
    } else {
      throw new ApiError(
        'Cannot reach the Threadline API to renew your session. Check your connection and try again.',
        { code: 'network_error' },
      );
    }
  }

  if (!response.ok) {
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    const detail = data?.error || {};
    if (response.status === 401 && !isPublic) {
      clearSessionTokens();
      unauthorizedHandler?.();
    }
    throw new ApiError(detail.message || `Download failed with status ${response.status}`, {
      status: response.status,
      code: detail.code || 'request_failed',
    });
  }

  const disposition = response.headers.get('Content-Disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = match?.[1] || fallbackName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function uploadSource(projectId, { files, name, sensitivity, visibility }) {
  const form = new FormData();
  for (const file of files) form.append('files', file);
  if (name) form.append('name', name);
  form.append('sensitivity', sensitivity || 'internal');
  if (visibility) form.append('visibility', JSON.stringify(visibility));
  return request(`/api/projects/${projectId}/sources/upload`, { method: 'POST', body: form });
}

export function errorMessage(error) {
  if (error instanceof ApiError) {
    // A rejected form should say which field failed rather than only
    // "The request contains invalid fields".
    if (error.code === 'validation_error' && Array.isArray(error.details) && error.details.length > 0) {
      const messages = error.details
        .map((issue) => issue?.message)
        .filter((message) => typeof message === 'string' && message.length > 0);
      if (messages.length > 0) return messages.join(' · ');
    }
    if (error.code === 'unprocessable' && error.details?.pendingClaimIds?.length) {
      return `${error.message} (${error.details.pendingClaimIds.length} remaining)`;
    }
    return error.message;
  }
  return error?.message || 'Something went wrong';
}

export function errorCode(error) {
  return error instanceof ApiError ? error.code : 'unknown';
}
