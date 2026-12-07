import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8080/api/v1';

export { API_URL };

/**
 * Access token: memory only, so an XSS payload cannot read it off disk and it
 * dies on reload.
 *
 * Refresh token and trusted-device token: httpOnly cookies set by the API
 * (`Path=/api/v1/auth`, `SameSite=Strict`, `Secure` in production). Nothing
 * long-lived is written to storage any more, so a script injected into the
 * console cannot lift a 30-day session out of localStorage.
 */
let accessToken: string | null = null;

export function setTokens(access: string | null): void {
  accessToken = access;
}

export const api = axios.create({
  baseURL: API_URL,
  headers: { 'X-Client': 'console' },
  // Required so the browser attaches the httpOnly refresh cookie.
  withCredentials: true,
});

api.interceptors.request.use((cfg) => {
  if (accessToken) cfg.headers.Authorization = `Bearer ${accessToken}`;
  return cfg;
});

let refreshing: Promise<string | null> | null = null;

async function doRefresh(): Promise<string | null> {
  try {
    // No body: the API reads the httpOnly refresh cookie and rotates it.
    const res = await axios.post(
      `${API_URL}/auth/refresh`,
      {},
      { withCredentials: true, headers: { 'X-Client': 'console' } },
    );
    setTokens(res.data.accessToken as string);
    return res.data.accessToken as string;
  } catch {
    setTokens(null);
    return null;
  }
}

/**
 * Refresh-token rotation is single-use. React StrictMode intentionally runs
 * mount effects twice in development, so both the boot sequence and 401
 * interceptor must share this one promise or the second request would look
 * like token reuse and revoke the session family.
 */
function refreshAccess(): Promise<string | null> {
  refreshing ??= doRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

api.interceptors.response.use(
  (res) => res,
  async (err: AxiosError) => {
    const original = err.config as
      | (InternalAxiosRequestConfig & { _retried?: boolean })
      | undefined;
    const isAuthRoute = original?.url?.includes('/auth/');

    // One silent refresh-and-retry per request. Auth routes are excluded so a
    // bad password never triggers the refresh loop.
    if (err.response?.status === 401 && original && !original._retried && !isAuthRoute) {
      original._retried = true;
      const token = await refreshAccess();
      if (token) {
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      }
      window.location.href = '/login';
    }
    throw err;
  },
);

/**
 * Restores the session after a page reload. The console cannot know whether a
 * refresh cookie exists (it's httpOnly), so it always asks once; a signed-out
 * visitor simply gets a 401 and stays signed out.
 */
export async function bootRefresh(): Promise<boolean> {
  return (await refreshAccess()) !== null;
}

/**
 * Downloads a guarded endpoint as a file.
 *
 * A plain `<a href>`/`window.open` CANNOT work for these routes: the access
 * token is memory-only and attached by the request interceptor above, so a
 * browser navigation arrives with no `Authorization` header and the API, which
 * guards `/reports/loans.csv` with `@Roles` + `@RequirePermissions`, answers
 * 401. This still works for the PDF links because `/terms/*` is `@Public()`.
 *
 * Going through axios keeps the bearer token *and* the silent
 * refresh-and-retry, so an expired access token re-authenticates instead of
 * dumping the user at a JSON 401 in a new tab.
 */
export async function downloadFile(path: string, fallbackFilename: string): Promise<void> {
  const res = await api.get(path, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filenameFromHeaders(res.headers, fallbackFilename);
  document.body.append(a);
  a.click();
  a.remove();
  // Revoked on the next tick so the click has already consumed the URL.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Prefers the server's `Content-Disposition` name (it carries the date). */
function filenameFromHeaders(headers: Record<string, unknown>, fallback: string): string {
  const raw = headers['content-disposition'];
  if (typeof raw !== 'string') return fallback;
  const match = /filename="?([^";]+)"?/.exec(raw);
  return match?.[1] ?? fallback;
}

/**
 * Nest returns `message` as a string, or an array from ValidationPipe. A body
 * without one — or no response at all — tells the user nothing, so every
 * branch here names what actually went wrong.
 */
export function apiError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { message?: string | string[] } | undefined;
    const msg = data?.message;
    if (Array.isArray(msg)) {
      return 'Please check the information you entered and try again.';
    }
    if (typeof msg === 'string' && msg.trim()) return msg;

    // No response: DNS/CORS/connection refused — never the request's fault.
    if (!err.response) {
      return 'We could not connect. Check your internet connection and try again.';
    }
    const status = err.response.status;
    if (status >= 500) {
      return 'Something went wrong on our side. Please try again in a moment.';
    }
    return 'That request could not be completed. Please try again.';
  }
  // Thrown by our own helpers (storage PUT, file guards), the message is the
  // reason we want to show.
  if (err instanceof Error && err.message.trim()) return err.message;
  return 'Something went wrong';
}

/** The 402 body the billing capacity gate returns. */
interface ClientLimitBody {
  code?: string;
  message?: string;
  /** Free clients the plan grants once. */
  trialClients?: number;
  used?: number;
  unitPriceMinor?: string;
  passPriceMinor?: string;
}

function errorBody(err: unknown): ClientLimitBody | undefined {
  return axios.isAxiosError(err) ? (err.response?.data as ClientLimitBody | undefined) : undefined;
}

/**
 * True when the API refused the request for client capacity rather than
 * breaking. Distinguishing this from a plain failure matters: the fix is to buy
 * the monthly pass, not to retry or report a bug, so callers route to billing
 * instead of showing an error.
 */
export function isClientLimit(err: unknown): boolean {
  return (
    axios.isAxiosError(err) &&
    err.response?.status === 402 &&
    errorBody(err)?.code === 'CLIENT_LIMIT'
  );
}

/** The server's own explanation, including the live price, ready to display. */
export function clientLimitMessage(err: unknown): string {
  const body = errorBody(err);
  return body?.message?.trim()
    ? body.message
    : 'You have used your free clients. Pay for the monthly pass to keep inviting.';
}
