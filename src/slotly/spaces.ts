// Схема мест парковки и их состояние в приложении (демо-режим).
// Данные о машинах на местах — из той же симуляции «въезд/выезд», что и прогноз: она говорит, СКОЛЬКО машин
// на парковке, а здесь детерминированно раскладываем их по местам. Это НЕ данные датчиков — источник 'demo'.
import type { Lot } from '../data/places';
import { DESTINATIONS, LOTS } from '../data/places';
import type { Booking } from '../engine/model';
import { MIN } from '../engine/time';
import { haversine } from '../engine/geo';
import {
  DEFAULT_CANCEL, almatyDayStart, demoForeignClaims, fillRank, layoutFor, spaceStatus,
  type CancelRule, type Interval, type OccEvent, type OccSource, type SlotClaim, type Space, type SpaceStatus, type Zone,
} from './core';

const layoutCache = new Map<string, Zone[]>();

export function hasEv(lot: Lot) { return lot.features.some((f) => /зарядк/i.test(f)); }

export function zonesOf(lot: Lot): Zone[] {
  let z = layoutCache.get(lot.id);
  if (!z) { z = layoutFor(lot.id, lot.capacity, { ev: hasEv(lot), underground: lot.kind === 'underground' }); layoutCache.set(lot.id, z); }
  return z;
}
export const spacesOf = (lot: Lot) => zonesOf(lot).flatMap((z) => z.spaces);

const rankCache = new Map<string, Space[]>();
function byFillOrder(lot: Lot) {
  let r = rankCache.get(lot.id);
  if (!r) { r = [...spacesOf(lot)].sort((a, b) => fillRank(a) - fillRank(b)); rankCache.set(lot.id, r); }
  return r;
}

const foreignCache = new Map<string, SlotClaim[]>();
/** Брони «другого водителя» из демо-проверки двойной брони (живут до перезапуска приложения). */
export const extraForeign: SlotClaim[] = [];
/** «Чужие» брони в демо (детерминированные). Сервер их не создаёт — там только настоящие брони. */
export function foreignClaims(lot: Lot, now: number): SlotClaim[] {
  if (!lot.bookable) return [];
  const day = almatyDayStart(now);
  const key = `${lot.id}|${day}`;
  let c = foreignCache.get(key);
  if (!c) {
    if (foreignCache.size > 80) foreignCache.clear();
    c = demoForeignClaims(spacesOf(lot), day, 3);
    foreignCache.set(key, c);
  }
  const extra = extraForeign.filter((x) => x.spaceId.startsWith(lot.id + ':'));
  return extra.length ? [...c, ...extra] : c;
}

/** Свои брони с местом → занятые интервалы. */
export function ownClaims(bookings: Booking[], lotId?: string): SlotClaim[] {
  return bookings.filter((b) => b.spaceId && b.status === 'active' && (!lotId || b.lotId === lotId)).map((b) => ({
    id: b.id, spaceId: b.spaceId!, start: b.arriveAt, end: b.endAt, status: b.conflict?.status === 'open' ? 'conflict' : 'confirmed', userId: 'me',
  }));
}

export interface SpaceView extends SpaceStatus { space: Space; mine: boolean; foreign: boolean }

/**
 * Состояние всех мест парковки на интервал `at`.
 * occCount — сколько машин сейчас на парковке по симуляции; occEvents — сообщения датчиков, камер,
 * операторов и водителей (перекрывают симуляцию для своего места).
 */
export function lotSpaceStates(args: {
  lot: Lot; at: Interval; now: number; occCount: number; simUpdatedAt: number;
  bookings: Booking[]; occEvents: Record<string, OccEvent>;
}): Map<string, SpaceView> {
  const { lot, at, now, bookings, occEvents } = args;
  const own = ownClaims(bookings, lot.id);
  const foreign = foreignClaims(lot, now);
  const claims = [...own, ...foreign];
  const ownIds = new Set(own.map((c) => c.id));
  const checkedIn = new Set(bookings.filter((b) => b.checkedInAt).map((b) => b.id));
  // места, которые держат брони прямо сейчас (на них машины симуляции не ставим)
  const heldNow = new Set(claims.filter((c) => c.start <= now + 15 * MIN && c.end > now).map((c) => c.spaceId));
  const occupied = new Set<string>();
  let left = Math.max(0, Math.round(args.occCount));
  for (const sp of byFillOrder(lot)) {
    if (left <= 0) break;
    if (heldNow.has(sp.id)) continue;
    occupied.add(sp.id);
    left--;
  }
  const out = new Map<string, SpaceView>();
  for (const sp of spacesOf(lot)) {
    const ev = occEvents[sp.id];
    const occupiedNow = ev && ev.at >= args.simUpdatedAt - 60 * MIN
      ? { occupied: ev.state === 'occupied', source: ev.source, updatedAt: ev.at }
      : { occupied: occupied.has(sp.id), source: 'demo' as OccSource, updatedAt: args.simUpdatedAt };
    const st = spaceStatus({ space: sp, at, now, claims, occupiedNow, checkedIn });
    out.set(sp.id, { ...st, space: sp, mine: !!st.claimId && ownIds.has(st.claimId), foreign: !!st.claimId && (st.claimId.startsWith('demo:') || st.claimId.startsWith('other:')) });
  }
  return out;
}

/** Лучшее свободное место: ближе ко въезду; EV-места — только если других нет. */
export function bestFree(states: Map<string, SpaceView>, preferEv = false): Space | null {
  const free = [...states.values()].filter((v) => v.state === 'free' && v.space.kind !== 'accessible');
  if (!free.length) return null;
  const score = (v: SpaceView) => fillRank(v.space) + (v.space.kind === 'ev' ? (preferEv ? -5 : 5) : 0);
  return free.sort((a, b) => score(a) - score(b))[0].space;
}

export const SOURCE_LABEL: Record<OccSource, string> = {
  sensor: 'датчик места', camera: 'камера', operator: 'оператор парковки', user: 'сообщение водителя', demo: 'демо-симуляция (не реальные датчики)',
};
export const STATE_LABEL = { free: 'Свободно', booked: 'Забронировано', occupied: 'Занято', conflict: 'Конфликт бронирования' } as const;

/** Адрес парковки для «Моих броней»: улица из названия или адрес ближайшего ориентира. */
export function lotAddress(lot: Lot): string {
  const m = /((?:ул|пр)\.\s[^,()]+(?:\s\([^)]*\))?)/.exec(lot.name);
  if (m) return `${m[1].trim()}, Алматы`;
  const d = DESTINATIONS.find((x) => x.id === lot.near);
  return d ? `${d.address}, Алматы` : 'Алматы';
}

/** Правила отмены парковки (демо): у короткой стоянки вокзала окно меньше и без возврата при поздней отмене. */
export function cancelRuleFor(lot: Lot): CancelRule {
  if (lot.maxMin && lot.maxMin <= 60) return { freeUntilMin: 5, lateFeeShare: 1, graceMin: 5 };
  return DEFAULT_CANCEL;
}

/** Ближайшие парковки с бронью — для альтернатив при конфликте. */
export function nearbyBookable(lot: Lot, maxM = 1500): { lot: Lot; distM: number }[] {
  return LOTS.filter((l) => l.bookable && !l.closedReason)
    .map((l) => ({ lot: l, distM: Math.round(haversine(lot.lat, lot.lon, l.lat, l.lon)) }))
    .filter((x) => x.distM <= maxM)
    .sort((a, b) => a.distM - b.distM);
}
