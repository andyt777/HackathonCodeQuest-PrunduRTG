/**
 * Minimal JSON-over-HTTP client. Platform-independent (global fetch exists in React Native
 * and Node), so the same code is used by the app and by the integration tests.
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
  /** Per-request timeout (ms); e.g. an audio chunk that the server transcribes before answering. */
  timeoutMs?: number;
};

export type Http = <T>(path: string, options?: RequestOptions) => Promise<T>;

const VALIDATION_MESSAGE = 'Datele trimise nu sunt valide.';
const NETWORK_MESSAGE = 'Serverul nu poate fi contactat. Verifică conexiunea.';

export function createHttp(baseUrl: string, timeoutMs = 30_000): Http {
  const root = baseUrl.replace(/\/+$/, '');
  return async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    // FormData (file uploads) sets its own multipart Content-Type with the boundary.
    const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
    if (options.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    if (options.token) headers.Authorization = `Bearer ${options.token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${root}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : isForm ? (options.body as FormData) : JSON.stringify(options.body),
        signal: options.signal ?? controller.signal,
      });
    } catch {
      throw new ApiError(0, 'network', NETWORK_MESSAGE);
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 204) return undefined as T;
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) return data as T;

    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    if (err?.code) throw new ApiError(response.status, err.code, err.message ?? 'Eroare');
    if (response.status === 422) throw new ApiError(422, 'validation_error', VALIDATION_MESSAGE);
    throw new ApiError(response.status, 'http_error', `Eroare de server (${response.status}).`);
  };
}
