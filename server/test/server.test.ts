// Тесты сервера SLOTLY: node --test server/test/   (Node ≥ 22.18, без зависимостей)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { createSlotlyServer } from '../index.ts';
import { MIN_MS, almatyDayStart } from '../../src/slotly/core.ts';

const DB = join(tmpdir(), `slotly-test-${process.pid}.sqlite`);
let clock = almatyDayStart(Date.UTC(2026, 11, 10, 12)) + 9 * 60 * MIN_MS; // 10 декабря, 9:00 по Алматы
const OP = 'op-secret-key';
const DEV = 'device-secret-key';
const srv = createSlotlyServer({ dbPath: DB, now: () => clock, operatorKey: OP, deviceKey: DEV });
let base = '';

before(async () => {
  await new Promise<void>((r) => srv.server.listen(0, '127.0.0.1', () => r()));
  const a = srv.server.address();
  base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => { srv.server.close(); for (const s of ['', '-wal', '-shm']) rmSync(DB + s, { force: true }); });

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() as any };
}
async function session() {
  const { data } = await call('POST', '/api/session');
  return { 'authorization': `Bearer ${data.token}` };
}
const H = 60 * MIN_MS;

test('бронь конкретного места и его состояние на схеме', async () => {
  const u = await session();
  const start = clock + H, end = start + 2 * H;
  const r = await call('POST', '/api/bookings', { spaceId: 'dp-under:A-010', start, end, payment: 'demo' }, u);
  assert.equal(r.status, 201);
  assert.match(r.data.ref, /^SL-[A-Z0-9]{4}-\d{2}$/);
  assert.equal(r.data.spaceLabel, 'A-10');
  assert.equal(r.data.price, 400 * 1.5); // 30 мин бесплатно, затем 3 блока по 200 ₸
  const s = await call('GET', `/api/lots/dp-under/spaces?start=${start}&end=${end}`, undefined, u);
  const sp = s.data.spaces.find((x: any) => x.id === 'dp-under:A-010');
  assert.equal(sp.state, 'booked');
  assert.equal(sp.mine, true);
});

test('20 одновременных запросов на одно место и время — подтверждается ровно один', async () => {
  const users = await Promise.all(Array.from({ length: 20 }, session));
  const start = clock + 3 * H, end = start + H;
  const res = await Promise.all(users.map((u) => call('POST', '/api/bookings', { spaceId: 'es-under:B-003', start, end }, u)));
  assert.equal(res.filter((r) => r.status === 201).length, 1);
  assert.equal(res.filter((r) => r.status === 409 && r.data.error === 'SLOT_TAKEN').length, 19);
});

test('пересекающиеся интервалы отклоняются, соседние — разрешены', async () => {
  const a = await session(), b = await session();
  const s = clock + 5 * H;
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'mega-under:C-001', start: s, end: s + 2 * H }, a)).status, 201);
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'mega-under:C-001', start: s + H, end: s + 3 * H }, b)).status, 409);
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'mega-under:C-001', start: s - H, end: s + 15 * MIN_MS }, b)).status, 409);
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'mega-under:C-001', start: s + 2 * H, end: s + 3 * H }, b)).status, 201);
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'mega-under:C-002', start: s, end: s + 2 * H }, b)).status, 201);
});

test('база сама запрещает пересечение, даже при записи в обход API', () => {
  const db = srv.db;
  db.prepare("INSERT INTO users (id, token_hash, created_at) VALUES ('raw', 'x', 0)").run();
  const ins = db.prepare(`INSERT INTO bookings (id, ref, user_id, lot_id, space_id, start_ms, end_ms, status, price, created_at)
    VALUES (?, ?, 'raw', 'gp-main', 'gp-main:A-005', ?, ?, 'confirmed', 0, 0)`);
  ins.run('r1', 'SL-RAW1-11', 1000, 5000);
  assert.throws(() => ins.run('r2', 'SL-RAW2-22', 4000, 9000), /SLOT_TAKEN/);
  ins.run('r3', 'SL-RAW3-33', 5000, 9000); // встык — можно
  assert.throws(() => db.prepare("UPDATE bookings SET start_ms = 4500 WHERE id = 'r3'").run(), /SLOT_TAKEN/);
});

test('проверки запроса: прошлое, длительность, неизвестное место, парковка без брони', async () => {
  const u = await session();
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'dp-under:A-011', start: clock - 2 * H, end: clock }, u)).status, 400);
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'dp-under:A-011', start: clock + H, end: clock + H + 10 * MIN_MS }, u)).status, 400);
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'dp-under:Z-999', start: clock + H, end: clock + 2 * H }, u)).status, 404);
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'dp-street:A-001', start: clock + H, end: clock + 2 * H }, u)).status, 400);
  assert.equal((await call('POST', '/api/bookings', { spaceId: 'x', start: 1, end: 2 })).status, 401);
});

test('разграничение доступа: чужую бронь нельзя ни увидеть, ни отменить', async () => {
  const a = await session(), b = await session();
  const r = await call('POST', '/api/bookings', { spaceId: 'ar-tsum:A-020', start: clock + 2 * H, end: clock + 3 * H }, a);
  assert.equal(r.status, 201);
  assert.equal((await call('POST', `/api/bookings/${r.data.id}/cancel`, {}, b)).status, 404);
  const listB = await call('GET', '/api/bookings', undefined, b);
  assert.equal(listB.data.some((x: any) => x.id === r.data.id), false);
  assert.equal((await call('GET', '/api/operator/conflicts', undefined, { 'x-operator-key': 'wrong' })).status, 403);
  assert.equal((await call('POST', '/api/occupancy', { spaceId: 'ar-tsum:A-020', state: 'occupied', source: 'sensor' })).status, 403);
});

test('отмена по правилам: бесплатно заранее, поздно — удержание 50%, после прибытия — нельзя', async () => {
  const u = await session();
  const early = await call('POST', '/api/bookings', { spaceId: 'gb-multi:A-004', start: clock + 2 * H, end: clock + 4 * H, payment: 'demo' }, u);
  const c1 = await call('POST', `/api/bookings/${early.data.id}/cancel`, {}, u);
  assert.equal(c1.status, 200);
  assert.equal(c1.data.quote.fee, 0);
  assert.equal(c1.data.booking.payment.status, 'demo_refund_requested');

  // сразу после брони отмена бесплатна (5 минут на передумать), потом — удержание 50%
  const late = await call('POST', '/api/bookings', { spaceId: 'gb-multi:A-005', start: clock + 14 * MIN_MS, end: clock + 2 * H, payment: 'demo' }, u);
  const grace = await call('POST', '/api/bookings', { spaceId: 'gb-multi:A-007', start: clock + 14 * MIN_MS, end: clock + 2 * H, payment: 'demo' }, u);
  assert.equal((await call('POST', `/api/bookings/${grace.data.id}/cancel`, {}, u)).data.quote.fee, 0);
  clock += 6 * MIN_MS;
  const c2 = await call('POST', `/api/bookings/${late.data.id}/cancel`, {}, u);
  clock -= 6 * MIN_MS;
  assert.equal(c2.data.quote.fee, Math.round(late.data.price * 0.5));

  const now = await call('POST', '/api/bookings', { spaceId: 'gb-multi:A-006', start: clock, end: clock + H }, u);
  assert.equal((await call('POST', `/api/bookings/${now.data.id}/cancel`, {}, u)).data.error, 'TOO_LATE');
});

test('конфликт: «Место занято» → уведомления, альтернативы, перенос на другое место', async () => {
  const u = await session();
  const b = await call('POST', '/api/bookings', { spaceId: 'op-multi:A-008', start: clock + 5 * MIN_MS, end: clock + 2 * H, payment: 'demo' }, u);
  const occ = await call('POST', `/api/bookings/${b.data.id}/occupied`, {}, u);
  assert.equal(occ.status, 200);
  assert.equal(occ.data.booking.status, 'conflict');
  assert.ok(occ.data.alternatives.length > 0);
  const kinds = (await call('GET', '/api/notifications', undefined, u)).data.map((n: any) => n.kind);
  for (const k of ['confirmed', 'conflict', 'taken', 'alternative']) assert.ok(kinds.includes(k), k);

  const alt = occ.data.alternatives[0];
  const mv = await call('POST', `/api/conflicts/${occ.data.conflictId}/resolve`, { action: 'move', spaceId: alt.spaceId }, u);
  assert.equal(mv.status, 200);
  assert.equal(mv.data.booking.spaceId, alt.spaceId);
  assert.equal(mv.data.booking.payment.status, 'demo_paid');
  const list = (await call('GET', '/api/bookings', undefined, u)).data;
  assert.equal(list.find((x: any) => x.id === b.data.id).status, 'moved');
});

test('конфликт обнаруживает датчик; возврат и заявка оператору', async () => {
  const u = await session();
  const b = await call('POST', '/api/bookings', { spaceId: 'st-main:A-012', start: clock + 10 * MIN_MS, end: clock + 2 * H, payment: 'demo' }, u);
  const ev = await call('POST', '/api/occupancy', { spaceId: 'st-main:A-012', state: 'occupied', source: 'sensor' }, { 'x-device-key': DEV });
  assert.ok(ev.data.conflict);
  const s = await call('GET', `/api/lots/st-main/spaces?start=${clock}&end=${clock + H}`);
  const sp = s.data.spaces.find((x: any) => x.id === 'st-main:A-012');
  assert.equal(sp.state, 'conflict');
  assert.equal(sp.source, 'sensor');
  assert.equal((await call('POST', `/api/conflicts/${ev.data.conflict}/resolve`, { action: 'operator' }, u)).status, 200);
  const ops = await call('GET', '/api/operator/conflicts', undefined, { 'x-operator-key': OP });
  assert.equal(ops.data.find((c: any) => c.id === ev.data.conflict).operator_requested, 1);
  const rf = await call('POST', `/api/conflicts/${ev.data.conflict}/resolve`, { action: 'refund' }, u);
  assert.equal(rf.status, 200);
  const after = (await call('GET', '/api/bookings', undefined, u)).data.find((x: any) => x.id === b.data.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.payment.status, 'demo_refund_requested');
});

test('после отметки «я на месте» машина на месте — не конфликт; «скоро закончится»', async () => {
  const u = await session();
  const b = await call('POST', '/api/bookings', { spaceId: 'kb-yard:A-003', start: clock, end: clock + H }, u);
  await call('POST', `/api/bookings/${b.data.id}/arrive`, {}, u);
  const ev = await call('POST', '/api/occupancy', { spaceId: 'kb-yard:A-003', state: 'occupied', source: 'camera' }, { 'x-device-key': DEV });
  assert.equal(ev.data.conflict, null);
  clock += 50 * MIN_MS;
  srv.sweep();
  const n = (await call('GET', '/api/notifications', undefined, u)).data;
  assert.ok(n.some((x: any) => x.kind === 'ending'));
  clock -= 50 * MIN_MS;
});
