// Проверка автомобильных маршрутов по Алматы на настоящем маршрутизаторе (OSRM routing.openstreetmap.de).
// Запуск: node scripts/route-check.ts  (Node ≥ 22.18, нужен интернет). В GitHub — сценарий «Проверка маршрутов».
import { getRoutes, type Route } from '../src/route/route.ts';
import { lineOf, progress, pointAt, dist } from '../src/route/nav.ts';

type P = { lat: number; lon: number; name: string };
const P = (name: string, lat: number, lon: number): P => ({ name, lat, lon });
const CASES: [P, P][] = [
  [P('Сатпаева / Сейфуллина', 43.2345, 76.9310), P('Dostyk Plaza, подземный паркинг', 43.2326, 76.9571)],
  [P('мкр. Орбита', 43.2045, 76.8770), P('MEGA Alma-Ata', 43.2024, 76.8922)],
  [P('Райымбека / Сейфуллина', 43.2660, 76.9350), P('Зелёный базар', 43.2617, 76.9538)],
  [P('Абая / Достык', 43.2402, 76.9575), P('Esentai Mall', 43.2185, 76.9282)],
  [P('Вокзал Алматы-2', 43.2719, 76.9409), P('Центральный стадион', 43.2355, 76.9201)],
  [P('КБТУ', 43.2556, 76.9438), P('Медеу', 43.1580, 77.0573)],
];

let fail = 0;
const ok = (c: boolean, msg: string) => { console.log(`${c ? '  ✓' : '  ✗'} ${msg}`); if (!c) fail++; };
const km = (m: number) => (m / 1000).toFixed(2) + ' км';
const min = (s: number) => Math.round(s / 60) + ' мин';
const sameGeom = (a: Route, b: Route) => { const x = lineOf(a), y = lineOf(b); return Math.abs(x.total - y.total) < 30; };

for (const [a, b] of CASES) {
  console.log(`\n${a.name} → ${b.name} (по прямой ${km(dist([a.lat, a.lon], [b.lat, b.lon]))})`);
  const car = await getRoutes('car', a, b);
  const walk = await getRoutes('walk', a, b);
  const back = await getRoutes('car', b, a);
  const r = car[0];
  const crowM = dist([a.lat, a.lon], [b.lat, b.lon]);
  console.log(`  машина: ${km(r.distM)}, ${min(r.durS)}, средняя ${(r.distM / r.durS * 3.6).toFixed(0)} км/ч, вариантов ${car.length}, манёвров ${r.steps?.length ?? 0}`);
  for (const [i, alt] of car.slice(1).entries()) console.log(`    альтернатива ${i + 1}: ${km(alt.distM)}, ${min(alt.durS)}`);
  console.log(`  пешком: ${km(walk[0].distM)}, ${min(walk[0].durS)};  обратно на машине: ${km(back[0].distM)}`);
  console.log(`  манёвры: ${(r.steps ?? []).slice(0, 5).map((s) => s.text).join(' · ')}`);
  ok(r.source === 'osm' && r.mode === 'car', 'автомобильный маршрутизатор OSRM routed-car ответил');
  ok(lineOf(r).pts.length > 10, 'маршрут идёт по улицам, а не прямой');
  ok(r.distM >= crowM * 0.95 && r.distM <= crowM * 3.5, 'длина правдоподобна для города');
  const kmh = r.distM / r.durS * 3.6;
  ok(kmh > 12 && kmh < 75, `скорость машины правдоподобна (${kmh.toFixed(0)} км/ч)`);
  ok(walk[0].durS > r.durS, 'пешком дольше, чем на машине');
  ok(!sameGeom(r, walk[0]) || Math.abs(r.distM - walk[0].distM) > 50 || walk[0].durS / r.durS > 2, 'пеший маршрут — отдельный (другая скорость / геометрия)');
  ok((r.steps ?? []).some((s) => /Поверните|Держитесь|круговое/.test(s.text)), 'есть манёвры по-русски');
  const line = lineOf(r);
  const mid = progress(r, line, pointAt(line, line.total / 2));
  ok(Math.abs(mid.leftM - line.total / 2) < 5 && !mid.offRoute, 'прогресс посередине маршрута считается верно');
  ok(progress(r, line, line.pts[line.pts.length - 1]).arrived, 'прибытие в конце маршрута');
  if (Math.abs(back[0].distM - r.distM) > 100) console.log(`  туда и обратно разная длина (${km(r.distM)} / ${km(back[0].distM)}) — учтено одностороннее движение`);
}

// Пешеходный Арбат (ул. Жибек Жолы между Абылай хана и Панфилова): машина не должна ехать по нему
console.log('\nАрбат (пешеходная улица): север → юг через Жибек Жолы');
const n = { lat: 43.2640, lon: 76.9450 }, s = { lat: 43.2595, lon: 76.9450 };
const c = (await getRoutes('car', n, s))[0], w = (await getRoutes('walk', n, s))[0];
const onArbat = (rt: Route) => { const l = lineOf(rt); let m = 0; for (let i = 1; i < l.pts.length; i++) { const [la, lo] = l.pts[i]; if (Math.abs(la - 43.2617) < 0.0004 && lo > 76.9435 && lo < 76.9465) m += l.cum[i] - l.cum[i - 1]; } return m; };
console.log(`  машина: ${km(c.distM)}, по Арбату ${Math.round(onArbat(c))} м; пешком: ${km(w.distM)}, по Арбату ${Math.round(onArbat(w))} м`);
ok(c.distM > w.distM, 'машина объезжает пешеходную зону (путь длиннее пешего)');

console.log(fail ? `\nОшибок: ${fail}` : '\nВсе проверки пройдены');
process.exit(fail ? 1 : 0);
