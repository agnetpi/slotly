// Несколько процессов сервера на одной базе SQLite: двойной брони всё равно нет (BEGIN IMMEDIATE + триггер).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../index.ts', import.meta.url));

test('3 процесса × 10 параллельных запросов на одно место — одна бронь', async () => {
  const db = join(tmpdir(), `slotly-mp-${process.pid}.sqlite`);
  const ports = [18791, 18792, 18793];
  const kids: ChildProcess[] = [];
  try {
    // первый процесс создаёт схему, остальные стартуют следом
    for (const [i, port] of ports.entries()) {
      const k = spawn(process.execPath, [entry], { env: { ...process.env, PORT: String(port), SLOTLY_DB: db }, stdio: ['ignore', 'pipe', 'pipe'] });
      kids.push(k);
      await new Promise<void>((ok, fail) => {
        k.stdout!.on('data', (d) => { if (String(d).includes('SLOTLY API')) ok(); });
        k.on('exit', (c) => fail(new Error(`server ${i} exited ${c}`)));
      });
    }
    const start = Date.now() + 2 * 3600_000;
    const reqs = ports.flatMap((port) => Array.from({ length: 10 }, async () => {
      const s = await (await fetch(`http://127.0.0.1:${port}/api/session`, { method: 'POST' })).json() as { token: string };
      const r = await fetch(`http://127.0.0.1:${port}/api/bookings`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.token}` },
        body: JSON.stringify({ spaceId: 'dp-surface:A-001', start, end: start + 3600_000 }),
      });
      return r.status;
    }));
    const codes = await Promise.all(reqs);
    assert.equal(codes.filter((c) => c === 201).length, 1, String(codes));
    assert.equal(codes.filter((c) => c === 409).length, 29, String(codes));
  } finally {
    for (const k of kids) k.kill();
    for (const s of ['', '-wal', '-shm']) rmSync(db + s, { force: true });
  }
});
