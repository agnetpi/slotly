// Автомобильная навигация: разбор OSRM (основной + альтернативы, манёвры по-русски), прогресс по маршруту,
// сход с маршрута, прибытие, демо-движение.
import { expect, test } from 'vitest';
import { parseOsrm, osrmUrl, stepText, ruStreet, type Route } from '../src/route/route';
import { lineOf, progress, pointAt, inDist, altLabel, dist, OFF_ROUTE_M } from '../src/route/nav';

// Ответ OSRM в формате routing.openstreetmap.de (overview=full, geometries=geojson, steps=true, alternatives):
// Сатпаева → Жолдасбекова (Самал-2), упрощённая геометрия по улицам
const leg = (steps: unknown[]) => [{ steps }];
const step = (type: string, modifier: string | undefined, name: string, lon: number, lat: number, distance: number) =>
  ({ name, distance, maneuver: { type, modifier, location: [lon, lat] } });
const OSRM = {
  code: 'Ok',
  routes: [
    { distance: 3400, duration: 540, geometry: { coordinates: [[76.9310, 43.2345], [76.9450, 43.2345], [76.9450, 43.2300], [76.9567, 43.2300], [76.9567, 43.2334]] },
      legs: leg([
        step('depart', undefined, 'улица Сатпаева', 76.9310, 43.2345, 1130),
        step('new name', 'straight', 'улица Сатпаева', 76.9400, 43.2345, 0),
        step('turn', 'right', 'проспект Достык', 76.9450, 43.2345, 500),
        step('turn', 'left', 'улица Жолдасбекова', 76.9450, 43.2300, 950),
        step('turn', 'left', 'улица Мендикулова', 76.9567, 43.2300, 380),
        step('arrive', undefined, 'улица Мендикулова', 76.9567, 43.2334, 0),
      ]) },
    { distance: 3900, duration: 660, geometry: { coordinates: [[76.9310, 43.2345], [76.9310, 43.2300], [76.9567, 43.2300], [76.9567, 43.2334]] },
      legs: leg([step('depart', undefined, 'улица Сейфуллина', 76.9310, 43.2345, 500), step('turn', 'left', 'улица Жолдасбекова', 76.9310, 43.2300, 2100), step('arrive', undefined, '', 76.9567, 43.2334, 0)]) },
  ],
};

test('адрес OSRM: автомобильный профиль, манёвры и альтернативы; пеший — отдельный профиль', () => {
  const a = { lat: 43.2345, lon: 76.931 }, b = { lat: 43.2334, lon: 76.9567 };
  expect(osrmUrl('car', a, b)).toMatch(/routed-car\/route\/v1\/driving\/76\.931,43\.2345;76\.9567,43\.2334\?.*steps=true.*alternatives=2/);
  expect(osrmUrl('walk', a, b)).toMatch(/routed-foot\//);
  expect(osrmUrl('walk', a, b)).not.toMatch(/alternatives/);
});

test('OSRM: основной и альтернативный маршрут, расстояние, время, манёвры по-русски', () => {
  const rs = parseOsrm(OSRM, 'car');
  expect(rs).toHaveLength(2);
  expect(rs[0].mode).toBe('car');
  expect(rs[0].distM).toBe(3400);
  expect(rs[0].durS).toBe(540);
  const texts = rs[0].steps!.map((s) => s.text);
  expect(texts[0]).toBe('Езжайте по улица Сатпаева');
  expect(texts).toContain('Поверните направо — проспект Достык');
  expect(texts).toContain('Поверните налево — улица Жолдасбекова');
  expect(texts[texts.length - 1]).toBe('Вы у парковки');
  // смена названия улицы прямо — не манёвр
  expect(rs[0].steps!.filter((s) => s.turn === 'straight')).toHaveLength(0);
  expect(altLabel(rs[1], rs[0])).toBe('+2 мин');
  expect(altLabel(rs[0], rs[0])).toBe('быстрее всего');
  expect(stepText('arrive', '', 'walk')).toBe('Вы на месте');
});

test('прогресс по маршруту: осталось, следующий манёвр, прибытие', () => {
  const r: Route = parseOsrm(OSRM, 'car')[0];
  const line = lineOf(r);
  expect(line.total).toBeGreaterThan(2500);
  const start = progress(r, line, line.pts[0]);
  expect(start.leftM).toBeCloseTo(line.total, 0);
  expect(start.next?.turn).toBe('right');
  expect(start.arrived).toBe(false);
  const mid = progress(r, line, pointAt(line, line.total / 2));
  expect(Math.abs(mid.leftS - r.durS / 2)).toBeLessThan(2);
  expect(mid.offRoute).toBe(false);
  const end = progress(r, line, line.pts[line.pts.length - 1]);
  expect(end.arrived).toBe(true);
  expect(end.leftM).toBeLessThan(1);
});

test('сход с маршрута: дальше 50 м — перестроить; плохой сигнал учитывается', () => {
  const r = parseOsrm(OSRM, 'car')[0];
  const line = lineOf(r);
  const on = pointAt(line, 600);
  const away: [number, number] = [on[0] + 0.0012, on[1]]; // ≈ 130 м в сторону
  expect(dist(on, away)).toBeGreaterThan(OFF_ROUTE_M * 2);
  expect(progress(r, line, away).offRoute).toBe(true);
  const near: [number, number] = [on[0] + 0.0003, on[1]]; // ≈ 33 м
  expect(progress(r, line, near).offRoute).toBe(false);
  expect(progress(r, line, [on[0] + 0.0007, on[1]], 60).offRoute).toBe(false); // ≈ 78 м при точности 60 м — не сход
});

test('подписи расстояний до манёвра', () => {
  expect(inDist(10)).toBe('Сейчас');
  expect(inDist(87)).toBe('Через 90 м');
  expect(inDist(430)).toBe('Через 450 м');
  expect(inDist(1240)).toBe('Через 1,2 км');
});

test('казахские названия улиц из OpenStreetMap — по-русски в подсказках', () => {
  expect(ruStreet('Достық даңғылы')).toBe('пр. Достык');
  expect(ruStreet('Гоголь көшесі')).toBe('ул. Гоголь');
  expect(ruStreet('Орбита-1 шағын ауданы')).toBe('мкр. Орбита-1');
  expect(ruStreet('проспект Абая')).toBe('проспект Абая');
  expect(stepText('left', 'Төле би көшесі')).toBe('Поверните налево — ул. Толе би');
});
