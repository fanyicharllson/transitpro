// The ONLY way the app talks to the server.
// credentials: 'include' makes React Native keep and send the httpOnly session cookie
// (iOS and Android store it natively). Never save tokens in AsyncStorage.
//
// API_URL: the live server by default (the first call can take a minute while it wakes up).
// To use a server on your computer, set EXPO_PUBLIC_API_URL in mobile/.env (see mobile/.env.example).
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://transitpro-api-yrvl.onrender.com/api/v1';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = json.error ?? {};
    throw new ApiError(res.status, err.code ?? 'UNKNOWN', err.message ?? 'Request failed', err.details);
  }
  return json.data as T;
}
