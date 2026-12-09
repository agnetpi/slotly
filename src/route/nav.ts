// Ведение по маршруту: где вы на линии маршрута, сколько осталось, следующий манёвр, сошли ли с маршрута, приехали ли.
// Чистые функции без карты и React — проверяются тестами.
import type { Route, Step } from './route';

export type LL = [number, number];

const R = 6_371_000, rad = Math.PI / 180;
/** Расстояние между точками, м. */
export function dist(a: LL, b: LL): number {
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export interface Line { pts: LL[]; cum: number[]; total: number }

/** Линия маршрута одним массивом точек и накопленные расстояния. */
export function lineOf(route: Route): Line {
  const pts: LL[] = [];
  for (const s of route.segs) for (const p of s.pts) {
    const last = pts[pts.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
  }
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return { pts, cum, total: cum[cum.length - 1] ?? 0 };
}

/** Ближайшая точка линии к позиции: сколько метров от неё и сколько пройдено вдоль маршрута. */
export function project(line: Line, p: LL): { off: number; along: number; at: LL } {
  let best = { off: Infinity, along: 0, at: line.pts[0] ?? p };
  const kx = Math.cos(p[0] * rad);
  for (let i = 1; i < line.pts.length; i++) {
    const a = line.pts[i - 1], b = line.pts[i];
    // локальная плоская проекция — на отрезках в сотни метров погрешность сантиметровая
    const ax = (a[1] - p[1]) * kx, ay = a[0] - p[0], bx = (b[1] - p[1]) * kx, by = b[0] - p[0];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const q: LL = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const off = dist(p, q);
    if (off < best.off) best = { off, along: line.cum[i - 1] + (line.cum[i] - line.cum[i - 1]) * t, at: q };
  }
  return best;
}

/** Точка на маршруте через alongM метров от начала (для демо-поездки). */
export function pointAt(line: Line, alongM: number): LL {
  if (!line.pts.length) return [0, 0];
  if (alongM <= 0) return line.pts[0];
  for (let i = 1; i < line.pts.length; i++) {
    if (line.cum[i] >= alongM) {
      const seg = line.cum[i] - line.cum[i - 1] || 1, t = (alongM - line.cum[i - 1]) / seg;
      const a = line.pts[i - 1], b = line.pts[i];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
  }
  return line.pts[line.pts.length - 1];
}

export interface Progress {
  along: number;
  /** Осталось ехать, м и с (время — пропорционально оставшемуся пути). */
  leftM: number;
  leftS: number;
  /** Насколько позиция в стороне от маршрута, м. */
  off: number;
  offRoute: boolean;
  arrived: boolean;
  next: Step | null;
  /** Сколько метров до следующего манёвра. */
  toNextM: number;
}

export const OFF_ROUTE_M = 50;
export const ARRIVE_M = 35;

/** Где вы на маршруте. accuracy — точность геопозиции, м: плохой сигнал не считаем сходом с маршрута. */
export function progress(route: Route, line: Line, pos: LL, accuracy = 0): Progress {
  const pr = project(line, pos);
  const leftM = Math.max(0, line.total - pr.along);
  const leftS = line.total > 0 ? (route.durS * leftM) / line.total : 0;
  const end = line.pts[line.pts.length - 1] ?? pos;
  const arrived = dist(pos, end) <= ARRIVE_M + Math.min(accuracy, 30) || (leftM <= ARRIVE_M && pr.off <= OFF_ROUTE_M);
  const offRoute = !arrived && pr.off > OFF_ROUTE_M + Math.min(accuracy, 60);
  let next: Step | null = null, toNextM = leftM;
  for (const st of route.steps ?? []) {
    if (st.turn === 'depart') continue;
    const a = project(line, st.at).along;
    if (a > pr.along + 3) { next = st; toNextM = a - pr.along; break; }
  }
  return { along: pr.along, leftM, leftS, off: pr.off, offRoute, arrived, next, toNextM };
}

/** «Через 300 м» / «Через 1,2 км» / «Сейчас». */
export function inDist(m: number): string {
  if (m < 25) return 'Сейчас';
  if (m < 1000) return `Через ${m < 100 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50} м`;
  return `Через ${(m / 1000).toFixed(1).replace('.', ',')} км`;
}

/** Подпись альтернативы относительно лучшего маршрута: «+4 мин» или «быстрее всего». */
export function altLabel(r: Route, best: Route): string {
  const d = Math.round((r.durS - best.durS) / 60);
  return r === best || d <= 0 ? 'быстрее всего' : `+${d} мин`;
}
