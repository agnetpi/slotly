// Клиент API сервера SLOTLY (server/index.ts). Без зависимостей от интерфейса — проверяется тестами против настоящего сервера.
// Адрес сервера задаётся при сборке: VITE_SLOTLY_API=https://api.example.kz npm run build.
// Секретных ключей здесь нет и быть не должно: ключи операторов и датчиков живут только на сервере.

export interface ApiBooking {
  id: string; ref: string; lotId: string; lotName: string; spaceId: string; spaceLabel: string;
  start: number; end: number; status: 'confirmed' | 'active' | 'conflict' | 'cancelled' | 'completed' | 'moved';
  price: number; createdAt: number; checkedInAt: number | null;
  payment: { amount: number; status: string; provider: 'demo' } | null;
  conflict: { id: string; status: 'open' | 'resolved'; resolution: string | null; operatorRequested: boolean } | null;
}
export interface ApiAlternative { lotId: string; lotName: string; spaceId: string; spaceLabel: string; distM: number; price: number }
export interface ApiSpace { id: string; label: string; zone: string; kind: string; state: 'free' | 'booked' | 'occupied' | 'conflict'; source: string | null; updatedAt: number | null; mine: boolean }

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

export interface TokenStore { get(): string | null; set(t: string): void }

export function createApi(baseUrl: string, tokens: TokenStore, fetchImpl: typeof fetch = (...a) => fetch(...a)) {
  const base = baseUrl.replace(/\/+$/, '');

  async function raw<T>(method: string, path: string, body?: unknown, authed = true): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (authed) headers.authorization = `Bearer ${await session()}`;
    let r: Response;
    try {
      r = await fetchImpl(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ApiError(0, 'OFFLINE', 'Сервер SLOTLY недоступен. Проверьте интернет.');
    }
    const data = await r.json().catch(() => ({})) as { error?: string; message?: string };
    if (!r.ok) throw new ApiError(r.status, data.error ?? 'HTTP', data.message ?? `Ошибка ${r.status}`);
    return data as T;
  }

  let pending: Promise<string> | null = null;
  async function session(): Promise<string> {
    const t = tokens.get();
    if (t) return t;
    pending ??= raw<{ token: string }>('POST', '/api/session', undefined, false).then((s) => { tokens.set(s.token); return s.token; })
      .finally(() => { pending = null; });
    return pending;
  }

  return {
    health: () => raw<{ ok: boolean; time: number }>('GET', '/api/health', undefined, false),
    spaces: (lotId: string, start: number, end: number) =>
      raw<{ spaces: ApiSpace[] }>('GET', `/api/lots/${encodeURIComponent(lotId)}/spaces?start=${start}&end=${end}`).then((r) => r.spaces),
    book: (spaceId: string, start: number, end: number, payment: 'demo' | 'onsite') => raw<ApiBooking>('POST', '/api/bookings', { spaceId, start, end, payment }),
    list: () => raw<ApiBooking[]>('GET', '/api/bookings'),
    cancel: (id: string) => raw<{ booking: ApiBooking; quote: { fee: number; refund: number; reason: string } }>('POST', `/api/bookings/${id}/cancel`, {}),
    arrive: (id: string) => raw<ApiBooking>('POST', `/api/bookings/${id}/arrive`, {}),
    reportOccupied: (id: string) => raw<{ conflictId: string; booking: ApiBooking; alternatives: ApiAlternative[] }>('POST', `/api/bookings/${id}/occupied`, {}),
    alternatives: (id: string) => raw<ApiAlternative[]>('GET', `/api/bookings/${id}/alternatives`),
    resolve: (conflictId: string, action: 'move' | 'refund' | 'operator', spaceId?: string) =>
      raw<{ ok: true; booking?: ApiBooking }>('POST', `/api/conflicts/${conflictId}/resolve`, { action, spaceId }),
    notifications: () => raw<{ id: string; kind: string; title: string; text: string | null; at: number; read: number }[]>('GET', '/api/notifications'),
  };
}
export type SlotlyApi = ReturnType<typeof createApi>;
