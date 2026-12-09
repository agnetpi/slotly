// SLOTLY — общее ядро брони мест. Один и тот же код работает в приложении (демо-режим без сервера)
// и на сервере (server/index.ts). Поэтому здесь нет импортов: файл запускается в Node 22 как есть
// (встроенное удаление типов) и собирается Vite в приложение.

export const MIN_MS = 60_000;
const ALMATY_OFFSET = 5 * 60 * MIN_MS;

// ───────────────────────── места
export type SpaceState = 'free' | 'booked' | 'occupied' | 'conflict';
/** Откуда известно состояние места. 'demo' — симуляция, не реальное оборудование. */
export type OccSource = 'sensor' | 'camera' | 'operator' | 'user' | 'demo';
export type SpaceKind = 'regular' | 'ev' | 'accessible';

export interface Space {
  /** Уникальный идентификатор: «парковка:зона-номер», например dp-under:A-007. */
  id: string;
  lotId: string;
  zone: string;
  n: number;
  /** Подпись на схеме и в брони: A-07. */
  label: string;
  kind: SpaceKind;
  /** Номер ряда внутри зоны (0 — у проезда, 1 — напротив). */
  row: 0 | 1;
}

export interface Zone { id: string; title: string; spaces: Space[] }

export const ZONE_SIZE = 24;     // мест в зоне: два ряда по 12 вдоль проезда
const ROW = 12;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
export const spaceId = (lotId: string, zone: string, n: number) => `${lotId}:${zone}-${pad(n, 3)}`;

export function parseSpaceId(id: string): { lotId: string; zone: string; n: number } | null {
  const m = /^([a-z0-9-]+):([A-Z]{1,2})-(\d{3})$/.exec(id);
  return m ? { lotId: m[1], zone: m[2], n: Number(m[3]) } : null;
}

function zoneName(i: number) {
  const A = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  return i < A.length ? A[i] : A[Math.floor(i / A.length) - 1] + A[i % A.length];
}

/**
 * Схема мест парковки: зоны по 24 места. Первые места зоны A — для людей с инвалидностью,
 * затем (если есть зарядка) — места с зарядкой для электромобилей. Раскладка детерминирована:
 * одинаковая на телефоне и на сервере, поэтому id мест совпадают.
 */
export function layoutFor(lotId: string, capacity: number, opts: { ev?: boolean; underground?: boolean } = {}): Zone[] {
  const zones: Zone[] = [];
  const nZones = Math.max(1, Math.ceil(capacity / ZONE_SIZE));
  let left = capacity;
  const accessible = Math.max(1, Math.round(capacity * 0.02));
  const ev = opts.ev ? Math.max(2, Math.round(capacity * 0.03)) : 0;
  let k = 0;
  for (let z = 0; z < nZones; z++) {
    const zn = zoneName(z);
    const count = Math.min(ZONE_SIZE, left);
    left -= count;
    const spaces: Space[] = [];
    for (let i = 1; i <= count; i++, k++) {
      const kind: SpaceKind = k < accessible ? 'accessible' : k < accessible + ev ? 'ev' : 'regular';
      spaces.push({ id: spaceId(lotId, zn, i), lotId, zone: zn, n: i, label: `${zn}-${pad(i)}`, kind, row: i <= ROW ? 0 : 1 });
    }
    const level = opts.underground ? ` · уровень −${1 + Math.floor(z / 6)}` : '';
    zones.push({ id: zn, title: `Зона ${zn}${level}`, spaces });
  }
  return zones;
}

// ───────────────────────── интервалы и брони
export interface Interval { start: number; end: number }
export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

export type HoldStatus = 'confirmed' | 'active' | 'conflict';
/** Статусы, при которых бронь держит место: такие интервалы не могут пересекаться на одном месте. */
export const HOLDING: readonly string[] = ['confirmed', 'active', 'conflict'];

export interface SlotClaim extends Interval { id: string; spaceId: string; status: string; userId?: string }

export const MIN_DURATION_MIN = 30;
export const MAX_DURATION_MIN = 24 * 60;
export const STEP_MIN = 15;
/** Насколько начало брони может быть в прошлом (часы телефона и сервера расходятся). */
export const PAST_GRACE_MIN = 5;
/** Бронировать можно не дальше чем на 7 дней вперёд. */
export const HORIZON_DAYS = 7;

export interface BookingRequest { spaceId: string; start: number; end: number }

/** Проверка запроса без базы данных: формат места, длительность, границы времени. null — всё в порядке. */
export function validateRequest(r: BookingRequest, now: number): string | null {
  if (!parseSpaceId(r.spaceId)) return 'Неизвестное место.';
  if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) return 'Неверное время.';
  const dur = (r.end - r.start) / MIN_MS;
  if (dur < MIN_DURATION_MIN) return `Минимальная бронь — ${MIN_DURATION_MIN} минут.`;
  if (dur > MAX_DURATION_MIN) return 'Бронь не может быть дольше суток.';
  if (r.start < now - PAST_GRACE_MIN * MIN_MS) return 'Время прибытия уже прошло.';
  if (r.start > now + HORIZON_DAYS * 24 * 60 * MIN_MS) return `Бронировать можно не дальше чем на ${HORIZON_DAYS} дней вперёд.`;
  return null;
}

/** Первая бронь, которая держит то же место в пересекающийся интервал (кроме ignoreId). */
export function findClash(claims: Iterable<SlotClaim>, r: BookingRequest, ignoreId?: string): SlotClaim | null {
  for (const c of claims) {
    if (c.id === ignoreId || c.spaceId !== r.spaceId || !HOLDING.includes(c.status)) continue;
    if (overlaps(c, r)) return c;
  }
  return null;
}

const REF_CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Номер брони для пользователя и оператора: SL-7K2Q-48. */
export function bookingRef(rand: () => number = Math.random) {
  const p = (n: number) => Array.from({ length: n }, () => REF_CH[Math.floor(rand() * REF_CH.length)]).join('');
  return `SL-${p(4)}-${pad(Math.floor(rand() * 90) + 10)}`;
}

// ───────────────────────── отмена
export interface CancelRule { freeUntilMin: number; lateFeeShare: number; /** минут после создания брони, когда отмена бесплатна всегда */ graceMin?: number }
export const DEFAULT_CANCEL: CancelRule = { freeUntilMin: 15, lateFeeShare: 0.5, graceMin: 5 };

export interface CancelQuote { allowed: boolean; fee: number; refund: number; freeUntil: number; reason: string }

/**
 * Правила отмены: бесплатно в первые graceMin минут после брони и до (прибытие − freeUntilMin);
 * позже, но до прибытия — удерживается доля lateFeeShare от оплаченного; после времени прибытия бронь не отменяют, а завершают.
 */
export function cancelQuote(b: { start: number; paid: number; createdAt?: number }, now: number, rule: CancelRule = DEFAULT_CANCEL): CancelQuote {
  const freeUntil = b.start - rule.freeUntilMin * MIN_MS;
  if (now >= b.start) return { allowed: false, fee: 0, refund: 0, freeUntil, reason: 'Время прибытия наступило — бронь можно только завершить.' };
  const inGrace = b.createdAt != null && now - b.createdAt <= (rule.graceMin ?? 0) * MIN_MS;
  if (now < freeUntil || inGrace || b.paid === 0) return { allowed: true, fee: 0, refund: b.paid, freeUntil, reason: 'Бесплатная отмена.' };
  const fee = Math.round(b.paid * rule.lateFeeShare);
  return { allowed: true, fee, refund: b.paid - fee, freeUntil, reason: `Поздняя отмена: удерживается ${Math.round(rule.lateFeeShare * 100)}%.` };
}

// ───────────────────────── состояние места
export interface OccEvent { spaceId: string; state: 'occupied' | 'free'; source: OccSource; at: number }

export interface SpaceStatus {
  state: SpaceState;
  source: OccSource;
  updatedAt: number;
  /** Бронь, которая держит место в выбранный интервал (если есть). */
  claimId?: string;
}

/**
 * Итоговое состояние места для интервала:
 *  - «конфликт» — место держит бронь, а датчик/камера/оператор/водитель видят там машину до прибытия владельца;
 *  - «занято» — машина стоит сейчас, и интервал начинается скоро (машина не успеет уехать);
 *  - «забронировано» — пересекается с чужой или своей бронью;
 *  - иначе «свободно».
 */
export function spaceStatus(args: {
  space: Pick<Space, 'id'>; at: Interval; now: number; claims: Iterable<SlotClaim>;
  occupiedNow: { occupied: boolean; source: OccSource; updatedAt: number };
  /** Брони, владелец которых уже на месте (машина на месте — это он). */
  checkedIn?: ReadonlySet<string>;
  soonMin?: number;
}): SpaceStatus {
  const { space, at, now, occupiedNow, checkedIn } = args;
  const soon = at.start < now + (args.soonMin ?? 30) * MIN_MS;
  let holdNow: SlotClaim | null = null;
  let holdAt: SlotClaim | null = null;
  for (const c of args.claims) {
    if (c.spaceId !== space.id || !HOLDING.includes(c.status)) continue;
    if (c.status === 'conflict') return { state: 'conflict', source: occupiedNow.source, updatedAt: occupiedNow.updatedAt, claimId: c.id };
    if (c.start <= now + 15 * MIN_MS && c.end > now) holdNow = c;
    if (overlaps(c, at)) holdAt = c;
  }
  if (occupiedNow.occupied && holdNow && !checkedIn?.has(holdNow.id)) {
    return { state: 'conflict', source: occupiedNow.source, updatedAt: occupiedNow.updatedAt, claimId: holdNow.id };
  }
  if (holdAt) return { state: 'booked', source: occupiedNow.source, updatedAt: occupiedNow.updatedAt, claimId: holdAt.id };
  if (occupiedNow.occupied && soon) return { state: 'occupied', source: occupiedNow.source, updatedAt: occupiedNow.updatedAt };
  return { state: 'free', source: occupiedNow.source, updatedAt: occupiedNow.updatedAt };
}

// ───────────────────────── цена (единый расчёт для приложения и сервера)
export interface TariffLike { perHour: number; freeMin?: number; paidFrom?: number; paidTo?: number; dailyMax?: number }
export interface PriceBlocks { total: number; paidBlocks: number; freeBlocks: number; freeMin: number; capped: boolean }
export const PRICE_BLOCK_MIN = 30;

const almatyHour = (ms: number) => new Date(ms + ALMATY_OFFSET).getUTCHours();

/** Стоимость блоками по 30 минут с учётом бесплатных минут, платных часов и суточного максимума. */
export function priceBlocks(t: TariffLike, startMs: number, durationMin: number): PriceBlocks {
  if (t.perHour === 0) return { total: 0, paidBlocks: 0, freeBlocks: 0, freeMin: 0, capped: false };
  const freeMin = t.freeMin ?? 0;
  let paidBlocks = 0, freeBlocks = 0;
  for (let m = freeMin; m < durationMin; m += PRICE_BLOCK_MIN) {
    const h = almatyHour(startMs + m * MIN_MS);
    const paid = t.paidFrom == null || (h >= t.paidFrom && h < (t.paidTo ?? 24));
    if (paid) paidBlocks++; else freeBlocks++;
  }
  let total = Math.round((paidBlocks * t.perHour) / 2);
  let capped = false;
  if (t.dailyMax && total > t.dailyMax) { total = t.dailyMax; capped = true; }
  return { total, paidBlocks, freeBlocks, freeMin, capped };
}

// ───────────────────────── демо: детерминированные «чужие» брони и машины
export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Порядок, в котором места «заполняются» в демо-симуляции: ближние ко въезду — раньше, с примесью случайности. */
export function fillRank(sp: Space): number {
  const base = sp.kind === 'accessible' ? 2 : sp.kind === 'ev' ? 1.2 : 0;
  return base + (sp.n / ZONE_SIZE) * 0.6 + ((hash32(sp.id) % 1000) / 1000) * 0.9 + (sp.zone.length - 1) * 2 + (sp.zone.charCodeAt(sp.zone.length - 1) - 65) * 0.08;
}

/**
 * Брони других водителей в демо-режиме: детерминированы по месту и дню, чтобы проверка двойной брони
 * была видна без сервера. Это НЕ реальные брони — в интерфейсе подписаны «демо».
 */
export function demoForeignClaims(spaces: Space[], dayStartMs: number, days = 2): SlotClaim[] {
  const out: SlotClaim[] = [];
  for (let d = 0; d < days; d++) {
    const day = dayStartMs + d * 24 * 60 * MIN_MS;
    for (const sp of spaces) {
      const h = hash32(`${sp.id}|${d}`);
      if (h % 100 >= 9) continue;                       // ≈9% мест с чужой бронью в день
      const startH = 8 + (h >>> 8) % 12;                // 8:00–19:00
      const durH = 1 + (h >>> 16) % 3;                  // 1–3 часа
      const start = day + (startH * 60 + ((h >>> 20) % 4) * 15) * MIN_MS;
      out.push({ id: `demo:${sp.id}:${d}`, spaceId: sp.id, start, end: start + durH * 60 * MIN_MS, status: 'confirmed', userId: 'demo-other' });
    }
  }
  return out;
}

/** Начало суток по Алматы для момента ms. */
export function almatyDayStart(ms: number) {
  const t = new Date(ms + ALMATY_OFFSET);
  return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - ALMATY_OFFSET;
}
