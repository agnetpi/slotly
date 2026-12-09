// SLOTLY API — сервер брони конкретных мест.
// Без внешних зависимостей: Node.js ≥ 22.18 (node:http, node:sqlite, node:crypto, запуск .ts без сборки).
//
// Главное правило: одно место не может держать две пересекающиеся по времени брони.
// Оно соблюдается на двух уровнях:
//   1) в транзакции BEGIN IMMEDIATE: проверка пересечения и вставка идут под блокировкой записи;
//   2) в самой базе: триггеры bookings_no_overlap_* отменяют INSERT/UPDATE, если пересечение всё-таки возникло
//      (например, при записи в базу в обход API). Для PostgreSQL то же самое — ограничение EXCLUDE (server/schema.postgres.sql).
//
// Платежей и возвратов по-настоящему нет: таблица payments хранит демо-записи (provider = 'demo').
// Реальные списания и возвраты подключаются только после интеграции с платёжной системой (см. docs/SLOTLY.md).

import { createServer as createHttp, type IncomingMessage, type ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  HOLDING, MIN_MS, bookingRef, cancelQuote, layoutFor, overlaps, parseSpaceId, priceBlocks, spaceStatus, validateRequest,
  type OccSource, type SlotClaim, type TariffLike,
} from '../src/slotly/core.ts';

interface LotSeed {
  id: string; name: string; lat: number; lon: number; capacity: number; kind: string; type: string;
  bookable: boolean; tariff: TariffLike; hours: [number, number] | null; ev: boolean;
}

export interface ServerOptions {
  dbPath?: string;
  /** Часы сервера (в тестах подменяются). */
  now?: () => number;
  /** Ключ операторов парковок. Только из переменных окружения, никогда в клиентском коде. */
  operatorKey?: string;
  /** Ключ датчиков и камер. */
  deviceKey?: string;
  /** Разрешённые источники (CORS). */
  corsOrigins?: string[];
  /** Разрешить брони в прошлом — только для демо-часов приложения. */
  allowPast?: boolean;
  seedPath?: string;
}

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'driver' CHECK (role IN ('driver')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS parking_lots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  lat REAL NOT NULL, lon REAL NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  kind TEXT NOT NULL, type TEXT NOT NULL,
  bookable INTEGER NOT NULL,
  tariff_json TEXT NOT NULL,
  hours_json TEXT,
  ev INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS parking_spaces (
  id TEXT PRIMARY KEY,
  lot_id TEXT NOT NULL REFERENCES parking_lots(id),
  zone TEXT NOT NULL, n INTEGER NOT NULL, label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('regular', 'ev', 'accessible')),
  UNIQUE (lot_id, zone, n)
);
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  lot_id TEXT NOT NULL REFERENCES parking_lots(id),
  space_id TEXT NOT NULL REFERENCES parking_spaces(id),
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'active', 'conflict', 'cancelled', 'completed', 'moved')),
  price INTEGER NOT NULL CHECK (price >= 0),
  created_at INTEGER NOT NULL,
  checked_in_at INTEGER,
  closed_at INTEGER,
  moved_from TEXT REFERENCES bookings(id),
  ending_notified INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS bookings_space_time ON bookings (space_id, start_ms, end_ms);
CREATE INDEX IF NOT EXISTS bookings_user ON bookings (user_id);

-- Защита от двойной брони на уровне базы
CREATE TRIGGER IF NOT EXISTS bookings_no_overlap_insert
BEFORE INSERT ON bookings
WHEN NEW.status IN ('confirmed', 'active', 'conflict')
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN') WHERE EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.space_id = NEW.space_id AND b.status IN ('confirmed', 'active', 'conflict')
      AND b.start_ms < NEW.end_ms AND NEW.start_ms < b.end_ms);
END;
CREATE TRIGGER IF NOT EXISTS bookings_no_overlap_update
BEFORE UPDATE OF space_id, start_ms, end_ms, status ON bookings
WHEN NEW.status IN ('confirmed', 'active', 'conflict')
BEGIN
  SELECT RAISE(ABORT, 'SLOT_TAKEN') WHERE EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.id <> NEW.id AND b.space_id = NEW.space_id AND b.status IN ('confirmed', 'active', 'conflict')
      AND b.start_ms < NEW.end_ms AND NEW.start_ms < b.end_ms);
END;

CREATE TABLE IF NOT EXISTS occupancy_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  space_id TEXT NOT NULL REFERENCES parking_spaces(id),
  state TEXT NOT NULL CHECK (state IN ('occupied', 'free')),
  source TEXT NOT NULL CHECK (source IN ('sensor', 'camera', 'operator', 'user')),
  at INTEGER NOT NULL,
  reporter TEXT
);
CREATE INDEX IF NOT EXISTS occ_space_at ON occupancy_events (space_id, at);
CREATE TABLE IF NOT EXISTS conflicts (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id),
  space_id TEXT NOT NULL REFERENCES parking_spaces(id),
  source TEXT NOT NULL,
  detected_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
  resolution TEXT CHECK (resolution IN ('moved', 'refund_requested', 'operator', 'dismissed')),
  operator_requested INTEGER NOT NULL DEFAULT 0,
  resolved_at INTEGER
);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('confirmed', 'ending', 'conflict', 'taken', 'cancelled', 'alternative', 'refund', 'operator')),
  title TEXT NOT NULL, text TEXT,
  booking_id TEXT REFERENCES bookings(id),
  at INTEGER NOT NULL,
  read INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS notif_user ON notifications (user_id, at);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id),
  provider TEXT NOT NULL CHECK (provider IN ('demo')),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  status TEXT NOT NULL CHECK (status IN ('demo_paid', 'demo_refund_requested', 'demo_refunded', 'onsite')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

type Row = Record<string, unknown>;

export function createSlotlyServer(opts: ServerOptions = {}) {
  const now = opts.now ?? Date.now;
  const db = new DatabaseSync(opts.dbPath ?? ':memory:');
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);

  // ── справочник парковок и мест (те же id, что в приложении: src/slotly/core.ts → layoutFor)
  const seedFile = opts.seedPath ?? fileURLToPath(new URL('./lots.seed.json', import.meta.url));
  const seed = JSON.parse(readFileSync(seedFile, 'utf8')) as { lots: LotSeed[] };
  const insLot = db.prepare(`INSERT OR REPLACE INTO parking_lots (id, name, lat, lon, capacity, kind, type, bookable, tariff_json, hours_json, ev)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insSpace = db.prepare('INSERT OR IGNORE INTO parking_spaces (id, lot_id, zone, n, label, kind) VALUES (?, ?, ?, ?, ?, ?)');
  tx(() => {
    for (const l of seed.lots) {
      insLot.run(l.id, l.name, l.lat, l.lon, l.capacity, l.kind, l.type, l.bookable ? 1 : 0, JSON.stringify(l.tariff), l.hours ? JSON.stringify(l.hours) : null, l.ev ? 1 : 0);
      for (const z of layoutFor(l.id, l.capacity, { ev: l.ev, underground: l.kind === 'underground' })) {
        for (const s of z.spaces) insSpace.run(s.id, l.id, s.zone, s.n, s.label, s.kind);
      }
    }
  });
  const lotById = new Map(seed.lots.map((l) => [l.id, l]));

  function tx<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  // ── уведомления
  const insNotif = db.prepare('INSERT INTO notifications (id, user_id, kind, title, text, booking_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const notify = (userId: string, kind: string, title: string, text: string | null, bookingId: string | null) =>
    insNotif.run(randomUUID(), userId, kind, title, text, bookingId, now());

  // ── пользователи
  const userByToken = db.prepare('SELECT id FROM users WHERE token_hash = ?');
  function auth(req: IncomingMessage): string {
    const h = req.headers.authorization ?? '';
    const m = /^Bearer ([a-f0-9]{64})$/.exec(h);
    if (!m) throw new HttpError(401, 'AUTH', 'Нужна сессия: POST /api/session.');
    const u = userByToken.get(sha(m[1])) as Row | undefined;
    if (!u) throw new HttpError(401, 'AUTH', 'Сессия не найдена.');
    return u.id as string;
  }
  function requireKey(req: IncomingMessage, header: string, key: string | undefined) {
    const got = req.headers[header];
    if (!key) throw new HttpError(503, 'NO_KEY', 'Ключ не настроен на сервере (переменная окружения).');
    if (typeof got !== 'string' || !safeEq(got, key)) throw new HttpError(403, 'FORBIDDEN', 'Неверный ключ.');
  }

  // ── состояние мест
  const claimsForLot = db.prepare(`SELECT id, space_id AS spaceId, start_ms AS start, end_ms AS end, status, user_id AS userId, checked_in_at
    FROM bookings WHERE lot_id = ? AND status IN ('confirmed', 'active', 'conflict') AND end_ms > ?`);
  const lastOccForLot = db.prepare(`SELECT e.space_id, e.state, e.source, e.at FROM occupancy_events e
    JOIN parking_spaces s ON s.id = e.space_id
    WHERE s.lot_id = ? AND e.id = (SELECT MAX(id) FROM occupancy_events WHERE space_id = e.space_id)`);
  const spacesOfLot = db.prepare('SELECT id, zone, n, label, kind FROM parking_spaces WHERE lot_id = ? ORDER BY zone, n');

  function lotStates(lotId: string, start: number, end: number, userId: string | null) {
    const t = now();
    const claims = (claimsForLot.all(lotId, t) as Row[]).map((r) => ({ ...r }) as unknown as SlotClaim & { checked_in_at: number | null });
    const checkedIn = new Set(claims.filter((c) => c.checked_in_at).map((c) => c.id));
    const occ = new Map((lastOccForLot.all(lotId) as Row[]).map((r) => [r.space_id as string, r]));
    return (spacesOfLot.all(lotId) as Row[]).map((s) => {
      const e = occ.get(s.id as string);
      // нет данных от датчиков/камер/операторов — значит «свободно по данным брони», источник не указан
      const occupiedNow = e ? { occupied: e.state === 'occupied', source: e.source as OccSource, updatedAt: e.at as number }
        : { occupied: false, source: 'operator' as OccSource, updatedAt: 0 };
      const st = spaceStatus({ space: { id: s.id as string }, at: { start, end }, now: t, claims, occupiedNow, checkedIn });
      const mine = st.claimId ? claims.find((c) => c.id === st.claimId)?.userId === userId : false;
      return { id: s.id, label: s.label, zone: s.zone, kind: s.kind, state: st.state, source: e ? st.source : null, updatedAt: e ? st.updatedAt : null, mine };
    });
  }

  // ── брони
  const selBooking = db.prepare('SELECT * FROM bookings WHERE id = ? AND user_id = ?');
  const insBooking = db.prepare(`INSERT INTO bookings (id, ref, user_id, lot_id, space_id, start_ms, end_ms, status, price, created_at, moved_from)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?)`);
  const clashStmt = db.prepare(`SELECT id FROM bookings WHERE space_id = ? AND status IN ('confirmed', 'active', 'conflict')
    AND start_ms < ? AND ? < end_ms AND id <> ? LIMIT 1`);
  const insPayment = db.prepare('INSERT INTO payments (id, booking_id, provider, amount, status, created_at, updated_at) VALUES (?, ?, \'demo\', ?, ?, ?, ?)');

  function publicBooking(b: Row) {
    const lot = lotById.get(b.lot_id as string)!;
    const sp = parseSpaceId(b.space_id as string)!;
    const pay = db.prepare('SELECT amount, status FROM payments WHERE booking_id = ? ORDER BY created_at DESC LIMIT 1').get(b.id as string) as Row | undefined;
    const conflict = db.prepare('SELECT id, status, resolution, operator_requested FROM conflicts WHERE booking_id = ? ORDER BY detected_at DESC LIMIT 1').get(b.id as string) as Row | undefined;
    return {
      id: b.id, ref: b.ref, lotId: b.lot_id, lotName: lot.name, spaceId: b.space_id, spaceLabel: `${sp.zone}-${String(sp.n).padStart(2, '0')}`,
      start: b.start_ms, end: b.end_ms, status: b.status, price: b.price, createdAt: b.created_at, checkedInAt: b.checked_in_at ?? null,
      payment: pay ? { amount: pay.amount, status: pay.status, provider: 'demo' } : null,
      conflict: conflict ? { id: conflict.id, status: conflict.status, resolution: conflict.resolution, operatorRequested: !!conflict.operator_requested } : null,
    };
  }

  function createBooking(userId: string, body: Row, movedFrom: string | null = null) {
    const spaceId = String(body.spaceId ?? '');
    const start = Number(body.start), end = Number(body.end);
    const err = validateRequest({ spaceId, start, end }, opts.allowPast ? Math.min(now(), start) : now());
    if (err) throw new HttpError(400, 'INVALID', err);
    const sp = parseSpaceId(spaceId)!;
    const lot = lotById.get(sp.lotId);
    const exists = db.prepare('SELECT 1 FROM parking_spaces WHERE id = ?').get(spaceId);
    if (!lot || !exists) throw new HttpError(404, 'NO_SPACE', 'Такого места нет.');
    if (!lot.bookable) throw new HttpError(400, 'NOT_BOOKABLE', 'На этой парковке бронь недоступна.');
    if (lot.hours) {
      const h = (ms: number) => new Date(ms + 5 * 60 * MIN_MS).getUTCHours() + new Date(ms + 5 * 60 * MIN_MS).getUTCMinutes() / 60;
      if (h(start) < lot.hours[0] || h(start) >= lot.hours[1]) throw new HttpError(400, 'CLOSED', 'Парковка закрыта в это время.');
    }
    const price = priceBlocks(lot.tariff, start, Math.round((end - start) / MIN_MS)).total;
    const id = randomUUID();
    try {
      return tx(() => {
        // 1) проверка под блокировкой записи
        if (clashStmt.get(spaceId, end, start, movedFrom ?? '')) throw new HttpError(409, 'SLOT_TAKEN', 'Место уже забронировано на это время.');
        // 2) вставка; триггер в базе — вторая линия защиты
        insBooking.run(id, bookingRef(), userId, lot.id, spaceId, start, end, price, now(), movedFrom);
        const t = now();
        insPayment.run(randomUUID(), id, price, body.payment === 'demo' && price > 0 ? 'demo_paid' : 'onsite', t, t);
        return publicBooking(db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as Row);
      });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (String((e as Error).message).includes('SLOT_TAKEN')) throw new HttpError(409, 'SLOT_TAKEN', 'Место уже забронировано на это время.');
      throw e;
    }
  }

  function ownBooking(userId: string, id: string) {
    const b = selBooking.get(id, userId) as Row | undefined;
    // чужая бронь и несуществующая неотличимы — не раскрываем, что такая бронь есть
    if (!b) throw new HttpError(404, 'NOT_FOUND', 'Бронь не найдена.');
    return b;
  }

  /** Свободные места на ту же парковку и на ближайшие, на оставшееся время брони. */
  function alternatives(b: Row, limit = 6) {
    const t = now();
    const start = Math.max(t, b.start_ms as number), end = b.end_ms as number;
    const lot = lotById.get(b.lot_id as string)!;
    const near = [...lotById.values()].filter((l) => l.bookable)
      .map((l) => ({ l, d: Math.hypot((l.lat - lot.lat) * 111_320, (l.lon - lot.lon) * 111_320 * Math.cos((lot.lat * Math.PI) / 180)) }))
      .filter((x) => x.d < 1500).sort((a, z) => a.d - z.d).slice(0, 4);
    const out: { lotId: string; lotName: string; spaceId: string; spaceLabel: string; distM: number; price: number }[] = [];
    for (const { l, d } of near) {
      const free = lotStates(l.id, start, end, null).filter((s) => s.state === 'free');
      for (const s of free.slice(0, l.id === lot.id ? 3 : 1)) {
        out.push({ lotId: l.id, lotName: l.name, spaceId: s.id as string, spaceLabel: s.label as string, distM: Math.round(d),
          price: priceBlocks(l.tariff, start, Math.round((end - start) / MIN_MS)).total });
      }
      if (out.length >= limit) break;
    }
    return out;
  }

  function openConflict(b: Row, source: string) {
    const existing = db.prepare("SELECT id FROM conflicts WHERE booking_id = ? AND status = 'open'").get(b.id as string) as Row | undefined;
    if (existing) return existing.id as string;
    const cid = randomUUID();
    db.prepare("INSERT INTO conflicts (id, booking_id, space_id, source, detected_at, status) VALUES (?, ?, ?, ?, ?, 'open')")
      .run(cid, b.id as string, b.space_id as string, source, now());
    db.prepare("UPDATE bookings SET status = 'conflict' WHERE id = ?").run(b.id as string);
    const label = parseSpaceId(b.space_id as string)!;
    notify(b.user_id as string, 'conflict', 'Обнаружен конфликт брони', `Место ${label.zone}-${String(label.n).padStart(2, '0')} занято другим автомобилем. Выберите альтернативу или обратитесь к оператору.`, b.id as string);
    notify(b.user_id as string, 'taken', 'Место занято другим автомобилем', `Бронь ${b.ref}: источник — ${source}.`, b.id as string);
    return cid;
  }

  // ── маршруты
  type Handler = (req: IncomingMessage, body: Row, m: RegExpMatchArray, url: URL) => unknown;
  const routes: [string, RegExp, Handler][] = [
    ['GET', /^\/api\/health$/, () => ({ ok: true, service: 'slotly', time: now() })],

    ['POST', /^\/api\/session$/, () => {
      const token = randomBytes(32).toString('hex');
      const id = randomUUID();
      db.prepare('INSERT INTO users (id, token_hash, created_at) VALUES (?, ?, ?)').run(id, sha(token), now());
      return { userId: id, token };
    }],

    ['GET', /^\/api\/lots\/([a-z0-9-]+)\/spaces$/, (req, _b, m, url) => {
      if (!lotById.has(m[1])) throw new HttpError(404, 'NO_LOT', 'Парковка не найдена.');
      const start = Number(url.searchParams.get('start') ?? now());
      const end = Number(url.searchParams.get('end') ?? start + 60 * MIN_MS);
      let user: string | null = null;
      try { user = auth(req); } catch { /* схему можно смотреть без входа */ }
      return { lotId: m[1], start, end, spaces: lotStates(m[1], start, end, user) };
    }],

    ['POST', /^\/api\/bookings$/, (req, body) => {
      const user = auth(req);
      const b = createBooking(user, body);
      notify(user, 'confirmed', 'Бронь подтверждена', `${b.lotName}, место ${b.spaceLabel}. Номер брони ${b.ref}.`, b.id as string);
      return { status: 201, data: b };
    }],

    ['GET', /^\/api\/bookings$/, (req) => {
      const user = auth(req);
      return (db.prepare('SELECT * FROM bookings WHERE user_id = ? ORDER BY start_ms DESC LIMIT 200').all(user) as Row[]).map(publicBooking);
    }],

    ['POST', /^\/api\/bookings\/([0-9a-f-]{36})\/cancel$/, (req, _b, m) => {
      const user = auth(req);
      return tx(() => {
        const b = ownBooking(user, m[1]);
        if (!HOLDING.includes(b.status as string)) throw new HttpError(409, 'NOT_ACTIVE', 'Бронь уже закрыта.');
        const pay = db.prepare('SELECT id, amount, status FROM payments WHERE booking_id = ? ORDER BY created_at DESC LIMIT 1').get(b.id as string) as Row | undefined;
        const paid = pay?.status === 'demo_paid' ? (pay.amount as number) : 0;
        const q = cancelQuote({ start: b.start_ms as number, paid, createdAt: b.created_at as number }, now());
        if (!q.allowed) throw new HttpError(409, 'TOO_LATE', q.reason);
        db.prepare("UPDATE bookings SET status = 'cancelled', closed_at = ? WHERE id = ?").run(now(), b.id as string);
        if (pay && paid) db.prepare("UPDATE payments SET status = 'demo_refund_requested', updated_at = ? WHERE id = ?").run(now(), pay.id as string);
        notify(user, 'cancelled', 'Бронь отменена', `${b.ref}: ${q.reason}${q.refund ? ` К возврату ${q.refund} ₸ (демо).` : ''}`, b.id as string);
        return { booking: publicBooking(db.prepare('SELECT * FROM bookings WHERE id = ?').get(b.id as string) as Row), quote: q };
      });
    }],

    ['POST', /^\/api\/bookings\/([0-9a-f-]{36})\/arrive$/, (req, _b, m) => {
      const user = auth(req);
      const b = ownBooking(user, m[1]);
      if (!HOLDING.includes(b.status as string)) throw new HttpError(409, 'NOT_ACTIVE', 'Бронь уже закрыта.');
      db.prepare("UPDATE bookings SET checked_in_at = ?, status = CASE WHEN status = 'confirmed' THEN 'active' ELSE status END WHERE id = ?").run(now(), b.id as string);
      return publicBooking(db.prepare('SELECT * FROM bookings WHERE id = ?').get(b.id as string) as Row);
    }],

    // Кнопка «Место занято» у водителя
    ['POST', /^\/api\/bookings\/([0-9a-f-]{36})\/occupied$/, (req, _b, m) => {
      const user = auth(req);
      return tx(() => {
        const b = ownBooking(user, m[1]);
        if (!HOLDING.includes(b.status as string)) throw new HttpError(409, 'NOT_ACTIVE', 'Бронь уже закрыта.');
        db.prepare("INSERT INTO occupancy_events (space_id, state, source, at, reporter) VALUES (?, 'occupied', 'user', ?, ?)").run(b.space_id as string, now(), user);
        const cid = openConflict(b, 'user');
        const alts = alternatives(b);
        if (alts.length) notify(user, 'alternative', 'Найдено альтернативное место', `${alts[0].lotName}, место ${alts[0].spaceLabel}.`, b.id as string);
        return { conflictId: cid, booking: publicBooking(db.prepare('SELECT * FROM bookings WHERE id = ?').get(b.id as string) as Row), alternatives: alts };
      });
    }],

    ['GET', /^\/api\/bookings\/([0-9a-f-]{36})\/alternatives$/, (req, _b, m) => {
      const user = auth(req);
      return alternatives(ownBooking(user, m[1]));
    }],

    ['POST', /^\/api\/conflicts\/([0-9a-f-]{36})\/resolve$/, (req, body, m) => {
      const user = auth(req);
      return tx(() => {
        const c = db.prepare(`SELECT c.* FROM conflicts c JOIN bookings b ON b.id = c.booking_id WHERE c.id = ? AND b.user_id = ?`).get(m[1], user) as Row | undefined;
        if (!c) throw new HttpError(404, 'NOT_FOUND', 'Конфликт не найден.');
        if (c.status !== 'open') throw new HttpError(409, 'RESOLVED', 'Конфликт уже решён.');
        const b = ownBooking(user, c.booking_id as string);
        const action = String(body.action);
        if (action === 'operator') {
          db.prepare('UPDATE conflicts SET operator_requested = 1 WHERE id = ?').run(c.id as string);
          notify(user, 'operator', 'Заявка оператору отправлена', `Бронь ${b.ref}. Оператор парковки свяжется с вами.`, b.id as string);
          return { ok: true, action };
        }
        if (action === 'refund') {
          db.prepare("UPDATE bookings SET status = 'cancelled', closed_at = ? WHERE id = ?").run(now(), b.id as string);
          db.prepare("UPDATE payments SET status = 'demo_refund_requested', updated_at = ? WHERE booking_id = ? AND status = 'demo_paid'").run(now(), b.id as string);
          db.prepare("UPDATE conflicts SET status = 'resolved', resolution = 'refund_requested', resolved_at = ? WHERE id = ?").run(now(), c.id as string);
          notify(user, 'refund', 'Запрошен возврат оплаты', `Бронь ${b.ref}. Демо-режим: деньги не списывались, реальный возврат — после подключения платёжной системы.`, b.id as string);
          return { ok: true, action };
        }
        if (action === 'move') {
          const target = String(body.spaceId ?? '');
          const sp = parseSpaceId(target);
          if (!sp) throw new HttpError(400, 'INVALID', 'Укажите место.');
          const start = Math.max(now(), b.start_ms as number);
          // старая бронь закрывается, новая создаётся с той же проверкой пересечений
          db.prepare("UPDATE bookings SET status = 'moved', closed_at = ? WHERE id = ?").run(now(), b.id as string);
          const nb = createBookingInTx(user, { spaceId: target, start, end: b.end_ms }, b.id as string);
          db.prepare("UPDATE payments SET booking_id = ? WHERE booking_id = ?").run(nb.id as string, b.id as string);
          db.prepare("UPDATE conflicts SET status = 'resolved', resolution = 'moved', resolved_at = ? WHERE id = ?").run(now(), c.id as string);
          notify(user, 'confirmed', 'Бронь перенесена', `${nb.lotName}, место ${nb.spaceLabel}. Номер брони ${nb.ref}.`, nb.id as string);
          return { ok: true, action, booking: publicBooking(db.prepare('SELECT * FROM bookings WHERE id = ?').get(nb.id as string) as Row) };
        }
        throw new HttpError(400, 'INVALID', 'Неизвестное действие.');
      });
    }],

    // Датчики, камеры (ключ устройства) и операторы (ключ оператора)
    ['POST', /^\/api\/occupancy$/, (req, body) => {
      const source = String(body.source);
      if (source === 'operator') requireKey(req, 'x-operator-key', opts.operatorKey);
      else if (source === 'sensor' || source === 'camera') requireKey(req, 'x-device-key', opts.deviceKey);
      else throw new HttpError(400, 'INVALID', 'Источник: sensor, camera или operator. Водитель сообщает через /api/bookings/:id/occupied.');
      const spaceId = String(body.spaceId ?? '');
      const state = body.state === 'free' ? 'free' : 'occupied';
      if (!db.prepare('SELECT 1 FROM parking_spaces WHERE id = ?').get(spaceId)) throw new HttpError(404, 'NO_SPACE', 'Такого места нет.');
      return tx(() => {
        const t = now();
        db.prepare('INSERT INTO occupancy_events (space_id, state, source, at, reporter) VALUES (?, ?, ?, ?, ?)').run(spaceId, state, source, t, source);
        if (state !== 'occupied') return { ok: true, conflict: null };
        // Автоматическое обнаружение: место держит бронь «сейчас», а владелец ещё не отметил прибытие
        const b = db.prepare(`SELECT * FROM bookings WHERE space_id = ? AND status IN ('confirmed', 'active') AND checked_in_at IS NULL
          AND start_ms <= ? AND end_ms > ? LIMIT 1`).get(spaceId, t + 15 * MIN_MS, t) as Row | undefined;
        return { ok: true, conflict: b ? openConflict(b, source) : null };
      });
    }],

    ['GET', /^\/api\/operator\/conflicts$/, (req) => {
      requireKey(req, 'x-operator-key', opts.operatorKey);
      return db.prepare(`SELECT c.id, c.status, c.source, c.detected_at, c.operator_requested, b.ref, b.space_id, b.lot_id, b.start_ms, b.end_ms
        FROM conflicts c JOIN bookings b ON b.id = c.booking_id ORDER BY c.detected_at DESC LIMIT 100`).all();
    }],

    ['GET', /^\/api\/notifications$/, (req) => {
      const user = auth(req);
      return db.prepare('SELECT id, kind, title, text, booking_id AS bookingId, at, read FROM notifications WHERE user_id = ? ORDER BY at DESC LIMIT 100').all(user);
    }],
    ['POST', /^\/api\/notifications\/read$/, (req) => {
      const user = auth(req);
      db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(user);
      return { ok: true };
    }],
  ];

  function createBookingInTx(userId: string, body: Row, movedFrom: string) {
    // вызывается внутри уже открытой транзакции: те же проверки, без вложенного BEGIN
    const spaceId = String(body.spaceId);
    const start = Number(body.start), end = Number(body.end);
    const err = validateRequest({ spaceId, start, end }, opts.allowPast ? Math.min(now(), start) : now());
    if (err) throw new HttpError(400, 'INVALID', err);
    const sp = parseSpaceId(spaceId)!;
    const lot = lotById.get(sp.lotId);
    if (!lot || !lot.bookable || !db.prepare('SELECT 1 FROM parking_spaces WHERE id = ?').get(spaceId)) throw new HttpError(404, 'NO_SPACE', 'Такого места нет.');
    if (clashStmt.get(spaceId, end, start, movedFrom)) throw new HttpError(409, 'SLOT_TAKEN', 'Место уже забронировано на это время.');
    const id = randomUUID();
    const price = priceBlocks(lot.tariff, start, Math.round((end - start) / MIN_MS)).total;
    try {
      insBooking.run(id, bookingRef(), userId, lot.id, spaceId, start, end, price, now(), movedFrom);
    } catch (e) {
      if (String((e as Error).message).includes('SLOT_TAKEN')) throw new HttpError(409, 'SLOT_TAKEN', 'Место уже забронировано на это время.');
      throw e;
    }
    return publicBooking(db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) as Row);
  }

  // «Скоро закончится парковка» — раз в минуту
  function sweep() {
    const t = now();
    const ending = db.prepare(`SELECT * FROM bookings WHERE status IN ('confirmed', 'active') AND ending_notified = 0 AND end_ms > ? AND end_ms <= ?`).all(t, t + 15 * MIN_MS) as Row[];
    for (const b of ending) {
      db.prepare('UPDATE bookings SET ending_notified = 1 WHERE id = ?').run(b.id as string);
      notify(b.user_id as string, 'ending', 'Скоро закончится парковка', `Бронь ${b.ref} заканчивается через ${Math.max(1, Math.round(((b.end_ms as number) - t) / MIN_MS))} мин.`, b.id as string);
    }
    db.prepare("UPDATE bookings SET status = 'completed', closed_at = end_ms WHERE status IN ('confirmed', 'active') AND end_ms <= ?").run(t);
  }

  // ── HTTP
  const origins = opts.corsOrigins ?? ['http://localhost', 'https://localhost', 'capacitor://localhost', 'http://localhost:5180', 'http://localhost:4173'];
  const hits = new Map<string, { n: number; t: number }>();

  async function readBody(req: IncomingMessage): Promise<Row> {
    if (req.method !== 'POST') return {};
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > 16_384) throw new HttpError(413, 'TOO_BIG', 'Слишком большой запрос.');
      chunks.push(c as Buffer);
    }
    if (!size) return {};
    try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); return v && typeof v === 'object' ? v : {}; }
    catch { throw new HttpError(400, 'BAD_JSON', 'Тело запроса — не JSON.'); }
  }

  function send(res: ServerResponse, status: number, data: unknown) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify(data));
  }

  const server = createHttp(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && (origins.includes('*') || origins.includes(origin))) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'origin');
      res.setHeader('access-control-allow-headers', 'authorization, content-type');
      res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    // простое ограничение частоты: 120 запросов в минуту с одного адреса
    const ip = req.socket.remoteAddress ?? '?';
    const h = hits.get(ip);
    const t = Date.now();
    if (!h || t - h.t > 60_000) hits.set(ip, { n: 1, t });
    else if (++h.n > 120 && !ip.includes('127.0.0.1') && ip !== '::1') { send(res, 429, { error: 'RATE', message: 'Слишком много запросов.' }); return; }

    const url = new URL(req.url ?? '/', 'http://local');
    const route = routes.find(([m, re]) => m === req.method && re.test(url.pathname));
    if (!route) { send(res, 404, { error: 'NOT_FOUND', message: 'Нет такого адреса.' }); return; }
    try {
      const body = await readBody(req);
      const out = route[2](req, body, url.pathname.match(route[1])!, url) as { status?: number; data?: unknown } | unknown;
      if (out && typeof out === 'object' && 'status' in (out as object) && 'data' in (out as object)) {
        const o = out as { status: number; data: unknown };
        send(res, o.status, o.data);
      } else send(res, 200, out);
    } catch (e) {
      if (e instanceof HttpError) send(res, e.status, { error: e.code, message: e.message });
      else { console.error(e); send(res, 500, { error: 'INTERNAL', message: 'Внутренняя ошибка.' }); }
    }
  });

  const timer = setInterval(sweep, 60_000);
  timer.unref();
  server.on('close', () => { clearInterval(timer); db.close(); });

  return { server, db, sweep, lotStates };
}

// Запуск: node server/index.ts  (переменные окружения — в server/README.md)
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 8790);
  const { server } = createSlotlyServer({
    dbPath: process.env.SLOTLY_DB ?? 'slotly.sqlite',
    operatorKey: process.env.SLOTLY_OPERATOR_KEY,
    deviceKey: process.env.SLOTLY_DEVICE_KEY,
    corsOrigins: process.env.SLOTLY_CORS ? process.env.SLOTLY_CORS.split(',') : undefined,
    allowPast: process.env.SLOTLY_ALLOW_PAST === '1',
  });
  server.listen(port, () => console.log(`SLOTLY API: http://localhost:${port}/api/health`));
}
