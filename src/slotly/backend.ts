// Где проверяется бронь.
//  • Сервер SLOTLY (server/index.ts) — если при сборке задан VITE_SLOTLY_API. Тогда двойную бронь исключает база сервера.
//  • Демо-режим — если сервера нет. Та же проверка пересечений (core.findClash) выполняется на устройстве,
//    по своим броням и демо-броням «других водителей». Это честно подписано в интерфейсе: «демо, без сервера».
import { useStore } from '../store';
import { LOT_BY_ID, type Lot } from '../data/places';
import { MIN } from '../engine/time';
import { priceFor } from '../engine/pricing';
import type { Booking } from '../engine/model';
import { findClash, validateRequest, type OccSource, type Space } from './core';
import { extraForeign, foreignClaims, lotAddress, lotSpaceStates, nearbyBookable, ownClaims, spacesOf } from './spaces';
import { ApiError, createApi, type ApiBooking, type SlotlyApi } from './apiClient';

const API_URL = (import.meta.env?.VITE_SLOTLY_API as string | undefined) ?? '';
const TOKEN_KEY = 'slotly-session';

let api: SlotlyApi | null = null;
if (API_URL) {
  api = createApi(API_URL, {
    get: () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
    set: (t) => { try { localStorage.setItem(TOKEN_KEY, t); } catch { /* без сохранения — новая сессия при запуске */ } },
  });
}

export const backendMode: 'server' | 'demo' = api ? 'server' : 'demo';
export const backendLabel = api ? `Сервер SLOTLY · ${new URL(API_URL).host}` : 'Демо-режим: проверка брони на устройстве, сервер не подключён';

export class BookingError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

// Последовательная очередь: в демо запросы обрабатываются строго по одному — как транзакции на сервере.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T> | T): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface BookInput {
  lot: Lot; space: Space; start: number; durationMin: number; destName: string; pay: 'kaspi' | 'onsite';
  /** Только для демо-проверки: «другой водитель» бронирует то же место (см. «Демо-режим»). */
  asOther?: boolean;
}

/** Бронирует конкретное место. Бросает BookingError('SLOT_TAKEN'), если место держит другая бронь. */
export async function bookSpace(i: BookInput): Promise<Booking> {
  const st = useStore.getState();
  const end = i.start + i.durationMin * MIN;
  if (i.asOther && api) throw new BookingError('DEMO_ONLY', 'Проверка «двух водителей» — только в демо-режиме; на сервере её выполняют тесты (npm run test:server).');
  if (api) {
    let r: ApiBooking;
    try { r = await api.book(i.space.id, i.start, end, i.pay === 'kaspi' ? 'demo' : 'onsite'); }
    catch (e) { throw e instanceof ApiError ? new BookingError(e.code, e.message) : e; }
    const b = st.book({ lotId: i.lot.id, destName: i.destName, arriveAt: r.start, durationMin: i.durationMin, pay: i.pay,
      spaceId: r.spaceId, spaceLabel: r.spaceLabel, ref: r.ref, via: 'server', serverId: r.id });
    if (typeof b === 'string') throw new BookingError('LOCAL', b);
    return b;
  }
  return serial(async () => {
    await wait(380); // как сетевой запрос: интерфейс показывает «Проверяем…»
    const s = useStore.getState();
    const err = validateRequest({ spaceId: i.space.id, start: i.start, end }, s.sim.now);
    if (err) throw new BookingError('INVALID', err);
    const clash = findClash([...ownClaims(s.bookings), ...foreignClaims(i.lot, s.sim.now)], { spaceId: i.space.id, start: i.start, end });
    if (clash) throw new BookingError('SLOT_TAKEN', 'Место уже забронировано на это время.');
    if (i.asOther) {
      extraForeign.push({ id: `other:${Date.now()}:${Math.random()}`, spaceId: i.space.id, start: i.start, end, status: 'confirmed', userId: 'demo-other' });
      return null as unknown as Booking;
    }
    const b = s.book({ lotId: i.lot.id, destName: i.destName, arriveAt: i.start, durationMin: i.durationMin, pay: i.pay,
      spaceId: i.space.id, spaceLabel: i.space.label, ref: refNo(), via: 'demo' });
    if (typeof b === 'string') throw new BookingError('LOCAL', b);
    return b;
  });
}

function refNo() {
  const CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const p = (n: number) => Array.from({ length: n }, () => CH[Math.floor(Math.random() * CH.length)]).join('');
  return `SL-${p(4)}-${Math.floor(Math.random() * 90) + 10}`;
}

/** Демо-проверка защиты: два водителя одновременно бронируют одно место. Возвращает, сколько броней подтвердилось. */
export async function demoDoubleBookingCheck(lot: Lot, space: Space, start: number, durationMin: number) {
  const tries = [
    bookSpace({ lot, space, start, durationMin, destName: lot.short, pay: 'onsite', asOther: true }),
    bookSpace({ lot, space, start, durationMin, destName: lot.short, pay: 'onsite', asOther: true }),
  ];
  const res = await Promise.allSettled(tries);
  return { ok: res.filter((r) => r.status === 'fulfilled').length, rejected: res.filter((r) => r.status === 'rejected').length };
}

export interface Alternative { lot: Lot; space: Space; distM: number; price: number }

/** Свободные места на то же время: сначала на этой парковке, затем на ближайших. */
export function findAlternatives(b: Booking, limit = 6): Alternative[] {
  const s = useStore.getState();
  const lot = LOT_BY_ID[b.lotId];
  const at = { start: Math.max(s.sim.now, b.arriveAt), end: b.endAt };
  const out: Alternative[] = [];
  for (const { lot: l, distM } of nearbyBookable(lot)) {
    const states = lotSpaceStates({ lot: l, at, now: s.sim.now, occCount: s.sim.occ[l.id] ?? 0, simUpdatedAt: s.sim.histMin * MIN,
      bookings: s.bookings, occEvents: s.occEvents });
    const free = [...states.values()].filter((v) => v.state === 'free' && v.space.kind === 'regular' && v.space.id !== b.spaceId);
    for (const v of free.slice(0, l.id === lot.id ? 3 : 1)) {
      out.push({ lot: l, space: v.space, distM, price: priceOf(l, at.start, Math.round((at.end - at.start) / MIN)) });
    }
    if (out.length >= limit) break;
  }
  return out;
}
const priceOf = (lot: Lot, start: number, min: number) => priceFor(lot, start, min).total;

/** «Место занято»: фиксирует конфликт, шлёт уведомления и подбирает альтернативы. */
export async function reportOccupied(bookingId: string, source: OccSource = 'user'): Promise<Alternative[]> {
  const st = useStore.getState();
  const b = st.bookings.find((x) => x.id === bookingId);
  if (!b || b.status !== 'active' || !b.spaceId) return [];
  let conflictId = `cf-${b.id}`;
  if (api && b.serverId && source === 'user') {
    try { conflictId = (await api.reportOccupied(b.serverId)).conflictId; } catch (e) { throw e instanceof ApiError ? new BookingError(e.code, e.message) : e; }
  }
  st.setOccEvent({ spaceId: b.spaceId, state: 'occupied', source, at: st.sim.now });
  st.updateBooking(b.id, { conflict: { id: conflictId, status: 'open', source, detectedAt: st.sim.now } });
  const lot = LOT_BY_ID[b.lotId];
  st.notify({ kind: 'conflict', title: 'Обнаружен конфликт брони', text: `${lot.short}, место ${b.spaceLabel}: на месте другой автомобиль.`, bookingId: b.id, lotId: b.lotId });
  st.notify({ kind: 'taken', title: 'Место занято другим автомобилем', text: `Источник: ${source === 'user' ? 'ваше сообщение' : source === 'sensor' ? 'датчик места (демо)' : source}. Бронь ${b.ref ?? b.code}.`, bookingId: b.id, lotId: b.lotId });
  const alts = findAlternatives(useStore.getState().bookings.find((x) => x.id === bookingId)!);
  if (alts.length) st.notify({ kind: 'alternative', title: 'Найдено альтернативное место', text: `${alts[0].lot.short}, место ${alts[0].space.label}${alts[0].lot.id === lot.id ? ' — на этой же парковке' : `, ${alts[0].distM} м`}.`, bookingId: b.id, lotId: alts[0].lot.id });
  return alts;
}

/** Перенос брони на альтернативное место (с той же проверкой пересечений). */
export async function moveBooking(bookingId: string, alt: Alternative): Promise<Booking> {
  const st = useStore.getState();
  const b = st.bookings.find((x) => x.id === bookingId)!;
  const start = Math.max(st.sim.now, b.arriveAt);
  const durationMin = Math.max(30, Math.round((b.endAt - start) / MIN));
  let server: ApiBooking | undefined;
  if (api && b.serverId && b.conflict) {
    // на сервере перенос — одна транзакция: старая бронь закрывается, новая проходит ту же проверку пересечений
    try { server = (await api.resolve(b.conflict.id, 'move', alt.space.id)).booking; }
    catch (e) { throw e instanceof ApiError ? new BookingError(e.code, e.message) : e; }
  }
  // старая бронь закрывается как «перенесена»; оплата переходит на новую
  st.updateBooking(b.id, { status: 'cancelled', closedAt: st.sim.now, price: 0, movedTo: alt.space.id,
    conflict: b.conflict && { ...b.conflict, status: 'resolved', resolution: 'moved' }, ...(b.paid ? { paid: { ...b.paid, amount: 0 } } : {}) });
  try {
    let nb: Booking;
    if (server) {
      const r = useStore.getState().book({ lotId: alt.lot.id, destName: b.destName, arriveAt: server.start, durationMin: Math.round((server.end - server.start) / MIN),
        pay: 'onsite', spaceId: server.spaceId, spaceLabel: server.spaceLabel, ref: server.ref, via: 'server', serverId: server.id });
      if (typeof r === 'string') throw new BookingError('LOCAL', r);
      nb = r;
    } else nb = await bookSpace({ lot: alt.lot, space: alt.space, start, durationMin, destName: b.destName, pay: 'onsite' });
    const extra = b.paid ? Math.max(0, nb.price - b.paid.amount) : 0;
    const payNote = !b.paid ? (nb.price ? `Оплата на месте: ${nb.price} ₸.` : 'Бесплатно.') : extra ? `Доплата на месте: ${extra} ₸.` : 'Без доплаты.';
    useStore.getState().updateBooking(nb.id, { movedFrom: b.id, ...(b.paid ? { paid: { ...b.paid, amount: Math.min(b.paid.amount, nb.price) } } : {}) });
    st.notify({ kind: 'confirmed', title: 'Бронь перенесена', text: `${alt.lot.short}, место ${alt.space.label}. ${payNote}`, bookingId: nb.id, lotId: alt.lot.id });
    return useStore.getState().bookings.find((x) => x.id === nb.id) ?? nb;
  } catch (e) {
    // перенос не удался — возвращаем исходную бронь как была
    useStore.getState().updateBooking(b.id, { status: 'active', closedAt: undefined, price: b.price, movedTo: undefined, conflict: b.conflict, paid: b.paid });
    throw e;
  }
}

/** Возврат оплаты по конфликту. Демо: деньги не списывались — возврат только отмечается. */
export async function requestRefund(bookingId: string) {
  const st = useStore.getState();
  const b = st.bookings.find((x) => x.id === bookingId)!;
  if (api && b.serverId && b.conflict) await api.resolve(b.conflict.id, 'refund').catch(() => undefined);
  const paid = b.paid?.amount ?? 0;
  st.updateBooking(b.id, { status: 'cancelled', closedAt: st.sim.now, price: 0, refund: { amount: paid, fee: 0, status: 'requested', at: st.sim.now },
    conflict: b.conflict && { ...b.conflict, status: 'resolved', resolution: 'refund' }, ...(b.paid ? { paid: { ...b.paid, amount: 0 } } : {}) });
  st.notify({ kind: 'refund', title: 'Запрошен возврат оплаты', text: paid ? `${paid} ₸ по брони ${b.ref ?? b.code}. Демо: деньги не списывались.` : `Бронь ${b.ref ?? b.code} закрыта без оплаты.`, bookingId: b.id });
}

/** Заявка оператору парковки. Демо: заявка фиксируется в приложении, реального оператора нет. */
export async function callOperator(bookingId: string) {
  const st = useStore.getState();
  const b = st.bookings.find((x) => x.id === bookingId)!;
  if (api && b.serverId && b.conflict) await api.resolve(b.conflict.id, 'operator').catch(() => undefined);
  st.updateBooking(b.id, { conflict: b.conflict && { ...b.conflict, operatorRequested: true } });
  st.notify({ kind: 'operator', title: 'Заявка оператору отправлена (демо)', text: `${LOT_BY_ID[b.lotId].short}, бронь ${b.ref ?? b.code}. В рабочей версии оператор получит заявку и перезвонит.`, bookingId: b.id });
}

export async function checkIn(bookingId: string) {
  const st = useStore.getState();
  const b = st.bookings.find((x) => x.id === bookingId)!;
  if (api && b.serverId) await api.arrive(b.serverId).catch(() => undefined);
  st.updateBooking(b.id, { checkedInAt: st.sim.now });
  if (b.spaceId) st.setOccEvent({ spaceId: b.spaceId, state: 'occupied', source: 'user', at: st.sim.now });
}

/** Демо: датчик места «видит» чужую машину на ближайшей вашей брони — конфликт обнаруживается автоматически. */
export async function demoSensorIntrusion(): Promise<boolean> {
  const st = useStore.getState();
  const b = st.bookings.filter((x) => x.status === 'active' && x.spaceId && !x.checkedInAt && !x.conflict).sort((a, z) => a.arriveAt - z.arriveAt)[0];
  if (!b) return false;
  await reportOccupied(b.id, 'sensor');
  return true;
}

export const addressOf = (lotId: string) => lotAddress(LOT_BY_ID[lotId]);
export { spacesOf };

/** Состояние мест с сервера (только при подключённом сервере). */
export function serverSpaces(lotId: string, start: number, end: number) {
  if (!api) return Promise.reject(new Error('Сервер не подключён'));
  return api.spaces(lotId, start, end);
}

/** «Сейчас» для брони: демо-часы приложения или настоящее время, если подключён сервер. */
export const backendNow = () => (api ? Date.now() : useStore.getState().sim.now);
