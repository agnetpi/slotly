// Справочник парковок для сервера SLOTLY из данных приложения: npm run server:seed
import { LOTS } from '../src/data/places';
import { writeFileSync } from 'node:fs';
const lots = LOTS.map((l) => ({ id: l.id, name: l.name, lat: l.lat, lon: l.lon, capacity: l.capacity, kind: l.kind, type: l.type,
  bookable: l.bookable, tariff: l.tariff, hours: l.hours ?? null, ev: l.features.some((f) => /зарядк/i.test(f)) }));
writeFileSync(process.argv[2], JSON.stringify({ note: 'Генерируется из src/data/places.ts: npm run server:seed', lots }, null, 1));
console.log(lots.length, 'lots');
