// SLOTLY: места, состояния, правила отмены, демо-проверка двойной брони, конфликт и перенос.
import { beforeEach, describe, expect, test } from 'vitest';
import { useStore } from '../src/store';
import { LOT_BY_ID } from '../src/data/places';
import { MIN } from '../src/engine/time';
import { cancelQuote, findClash, layoutFor, overlaps, parseSpaceId, spaceStatus, type SlotClaim } from '../src/slotly/core';
import { bestFree, lotAddress, lotSpaceStates, spacesOf } from '../src/slotly/spaces';
import { BookingError, bookSpace, demoDoubleBookingCheck, findAlternatives, moveBooking, reportOccupied, requestRefund } from '../src/slotly/backend';

describe('схема мест', () => {
  test('у каждого места уникальный и стабильный id, число мест = ёмкость', () => {
    for (const lot of Object.values(LOT_BY_ID)) {
      const ids = spacesOf(lot).map((s) => s.id);
      expect(ids.length).toBe(lot.capacity);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every((id) => parseSpaceId(id)?.lotId === lot.id)).toBe(true);
    }
    expect(layoutFor('dp-under', 450)[0].spaces[9].id).toBe('dp-under:A-010');
  });
  test('места для людей с инвалидностью и с зарядкой', () => {
    const es = spacesOf(LOT_BY_ID['es-under']);
    expect(es.some((s) => s.kind === 'accessible')).toBe(true);
    expect(es.some((s) => s.kind === 'ev')).toBe(true);
    expect(spacesOf(LOT_BY_ID['dp-office']).some((s) => s.kind === 'ev')).toBe(false);
  });
  test('адрес парковки для «Моих броней»', () => {
    expect(lotAddress(LOT_BY_ID['dp-office'])).toMatch(/Мендикулова/);
    expect(lotAddress(LOT_BY_ID['mega-under'])).toMatch(/Розыбакиева/);
  });
});

describe('ядро брони', () => {
  const H = 60 * MIN;
  test('пересечение интервалов: встык — можно', () => {
    expect(overlaps({ start: 0, end: H }, { start: H, end: 2 * H })).toBe(false);
    expect(overlaps({ start: 0, end: H }, { start: H - 1, end: 2 * H })).toBe(true);
    const claims: SlotClaim[] = [{ id: 'a', spaceId: 'x:A-001', start: 0, end: H, status: 'confirmed' }, { id: 'b', spaceId: 'x:A-001', start: H, end: 2 * H, status: 'cancelled' }];
    expect(findClash(claims, { spaceId: 'x:A-001', start: H / 2, end: H })?.id).toBe('a');
    expect(findClash(claims, { spaceId: 'x:A-001', start: H, end: 2 * H })).toBeNull();
  });
  test('правила отмены: 5 минут на передумать, затем удержание до прибытия, после — нельзя', () => {
    const start = 100 * MIN;
    expect(cancelQuote({ start, paid: 600, createdAt: 90 * MIN }, 92 * MIN).fee).toBe(0);
    expect(cancelQuote({ start, paid: 600, createdAt: 60 * MIN }, 70 * MIN).fee).toBe(0);
    expect(cancelQuote({ start, paid: 600, createdAt: 60 * MIN }, 90 * MIN).fee).toBe(300);
    expect(cancelQuote({ start, paid: 600, createdAt: 60 * MIN }, 100 * MIN).allowed).toBe(false);
  });
  test('четыре состояния места', () => {
    const now = 0, at = { start: 10 * MIN, end: 70 * MIN };
    const claim: SlotClaim = { id: 'b', spaceId: 's', start: 5 * MIN, end: 60 * MIN, status: 'confirmed' };
    const occ = (o: boolean) => ({ occupied: o, source: 'sensor' as const, updatedAt: 0 });
    expect(spaceStatus({ space: { id: 's' }, at, now, claims: [], occupiedNow: occ(false) }).state).toBe('free');
    expect(spaceStatus({ space: { id: 's' }, at, now, claims: [claim], occupiedNow: occ(false) }).state).toBe('booked');
    expect(spaceStatus({ space: { id: 's' }, at, now, claims: [], occupiedNow: occ(true) }).state).toBe('occupied');
    expect(spaceStatus({ space: { id: 's' }, at, now, claims: [claim], occupiedNow: occ(true) }).state).toBe('conflict');
    expect(spaceStatus({ space: { id: 's' }, at, now, claims: [claim], occupiedNow: occ(true), checkedIn: new Set(['b']) }).state).toBe('booked');
  });
});

describe('демо-режим: бронь места на устройстве', () => {
  beforeEach(() => { useStore.getState().pinDemo(); });
  const lot = LOT_BY_ID['op-multi'];
  const statesAt = (start: number, minutes = 60) => {
    const s = useStore.getState();
    return lotSpaceStates({ lot, at: { start, end: start + minutes * MIN }, now: s.sim.now, occCount: s.sim.occ[lot.id] ?? 0,
      simUpdatedAt: s.sim.histMin * MIN, bookings: s.bookings, occEvents: s.occEvents });
  };

  test('машины симуляции разложены по местам: занятых столько же, сколько машин', () => {
    const s = useStore.getState();
    // короткий интервал: на нём «занято» не перекрывается будущими бронями
    const st = statesAt(s.sim.now + 5 * MIN, 1);
    const occupied = [...st.values()].filter((v) => v.state === 'occupied').length;
    expect(occupied).toBe(s.sim.occ[lot.id]);
    expect([...st.values()].every((v) => v.source === 'demo')).toBe(true);
  });

  test('двойная бронь одного места отклоняется, свою бронь видно как «Ваше»', async () => {
    const now = useStore.getState().sim.now;
    const start = Math.ceil((now + 30 * MIN) / (15 * MIN)) * 15 * MIN;
    const space = bestFree(statesAt(start))!;
    const r = await demoDoubleBookingCheck(lot, space, start, 60);
    expect(r.ok).toBe(1);
    expect(r.rejected).toBe(1);
    expect(statesAt(start).get(space.id)?.state).toBe('booked'); // бронь «другого водителя» видна на схеме
    const free2 = bestFree(statesAt(start))!;
    const b = await bookSpace({ lot, space: free2, start, durationMin: 60, destName: 'тест', pay: 'onsite' });
    expect(b.ref).toMatch(/^SL-[A-Z0-9]{4}-\d{2}$/);
    expect(statesAt(start).get(free2.id)?.mine).toBe(true);
    await expect_reject(() => bookSpace({ lot, space: free2, start: start + 30 * MIN, durationMin: 60, destName: 'тест', pay: 'onsite' }), 'SLOT_TAKEN');
  });

  test('«Место занято» → конфликт, уведомления, альтернативы; перенос и возврат', async () => {
    const now = useStore.getState().sim.now;
    const start = Math.ceil((now + 10 * MIN) / (15 * MIN)) * 15 * MIN;
    const space = bestFree(statesAt(start))!;
    const b = await bookSpace({ lot, space, start, durationMin: 120, destName: 'тест', pay: 'kaspi' });
    const alts = await reportOccupied(b.id, 'user');
    const cur = useStore.getState().bookings.find((x) => x.id === b.id)!;
    expect(cur.conflict?.status).toBe('open');
    expect(statesAt(start).get(space.id)?.state).toBe('conflict');
    const kinds = useStore.getState().inbox.map((i) => i.kind);
    expect(kinds).toContain('conflict');
    expect(kinds).toContain('taken');
    expect(alts.length).toBeGreaterThan(0);
    const nb = await moveBooking(b.id, alts[0]);
    expect(nb.spaceId).toBe(alts[0].space.id);
    expect(nb.paid?.amount).toBe(Math.min(b.paid!.amount, nb.price));
    expect(useStore.getState().bookings.find((x) => x.id === b.id)?.status).toBe('cancelled');

    const b2 = await bookSpace({ lot, space: bestFree(statesAt(start + 4 * 60 * MIN))!, start: start + 4 * 60 * MIN, durationMin: 60, destName: 'тест', pay: 'kaspi' });
    await reportOccupied(b2.id, 'sensor');
    await requestRefund(b2.id);
    const r2 = useStore.getState().bookings.find((x) => x.id === b2.id)!;
    expect(r2.status).toBe('cancelled');
    expect(r2.refund?.amount).toBe(b2.paid!.amount);
    expect(findAlternatives(nb).every((a) => a.space.id !== nb.spaceId)).toBe(true);
  });
});

async function expect_reject(fn: () => Promise<unknown>, code: string) {
  let err: unknown = null;
  try { await fn(); } catch (e) { err = e; }
  expect(err instanceof BookingError && err.code).toBe(code);
}
