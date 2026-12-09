// Клиент приложения (src/slotly/apiClient.ts) против настоящего сервера.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createSlotlyServer } from '../index.ts';
import { createApi, ApiError } from '../../src/slotly/apiClient.ts';

const srv = createSlotlyServer();
let url = '';
before(async () => {
  await new Promise<void>((r) => srv.server.listen(0, '127.0.0.1', () => r()));
  const a = srv.server.address();
  url = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
after(() => srv.server.close());

const mem = () => { let t: string | null = null; return { get: () => t, set: (v: string) => { t = v; } }; };

test('клиент: сессия, бронь, повтор чужим — SLOT_TAKEN, «Место занято» и перенос', async () => {
  const a = createApi(url, mem()), b = createApi(url, mem());
  assert.equal((await a.health()).ok, true);
  const start = Date.now() + 3600_000, end = start + 7200_000;
  const [r1, r2] = await Promise.allSettled([a.book('es-tower:A-002', start, end, 'demo'), b.book('es-tower:A-002', start, end, 'demo')]);
  const ok = [r1, r2].filter((r) => r.status === 'fulfilled');
  const bad = [r1, r2].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
  assert.equal(ok.length, 1);
  assert.ok(bad[0].reason instanceof ApiError && bad[0].reason.code === 'SLOT_TAKEN');
  const mine = (ok[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof a.book>>>).value;
  const owner = (await a.list()).some((x) => x.id === mine.id) ? a : b;
  const sp = await owner.spaces('es-tower', start, end);
  assert.equal(sp.find((s) => s.id === 'es-tower:A-002')?.mine, true);
  const occ = await owner.reportOccupied(mine.id);
  assert.equal(occ.booking.status, 'conflict');
  const mv = await owner.resolve(occ.conflictId, 'move', occ.alternatives[0].spaceId);
  assert.equal(mv.booking?.spaceId, occ.alternatives[0].spaceId);
});

test('клиент: сервер недоступен — понятная ошибка OFFLINE', async () => {
  const api = createApi('http://127.0.0.1:9', mem());
  await assert.rejects(api.health(), (e: unknown) => e instanceof ApiError && e.code === 'OFFLINE');
});
