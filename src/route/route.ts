// Маршруты «на машине» и «пешком» по настоящим улицам.
//   1) 2ГИС Routing API — если пользователь ввёл свой ключ: машина (transport: driving) с учётом пробок сейчас, пешком по тротуарам;
//   2) OSRM на routing.openstreetmap.de (без ключа): профиль routed-car — автомобильный граф OpenStreetMap
//      (только дороги для машин, одностороннее движение, запреты поворотов и проезда), routed-foot — пешеходный;
//   Оба сервиса отдают альтернативные маршруты, расстояние, время и манёвры.
//   3) нет сети — прямая линия с честной пометкой «по прямой».
// Ключ 2ГИС хранится только на телефоне (localStorage), в APK и репозитории его нет.
// В сервис маршрутов уходят только две точки: откуда и куда.

export type RouteMode = 'car' | 'walk';
/** Загруженность участка по 2ГИС: fast — свободно, normal, slow — плотно, jam — пробка. */
export type Jam = 'fast' | 'normal' | 'slow' | 'jam' | null;
export interface RouteSeg { pts: [number, number][]; jam: Jam }
/** Манёвр: где он ([lat, lon]), что делать и сколько ехать после него. */
export type Turn = 'depart' | 'left' | 'right' | 'slight-left' | 'slight-right' | 'sharp-left' | 'sharp-right' | 'straight' | 'uturn' | 'roundabout' | 'arrive';
export interface Step { at: [number, number]; turn: Turn; name: string; text: string; distM: number }
export interface Route {
  mode: RouteMode;
  source: '2gis' | 'osm' | 'line';
  durS: number;
  distM: number;
  /** Манёвры по порядку (у прямой линии их нет). */
  steps?: Step[];
  /** Обычное время в этот час (статистика 2ГИС) — чтобы показать, насколько пробки добавляют. */
  usualS?: number;
  segs: RouteSeg[];
}
export interface LatLon { lat: number; lon: number }

const KEY = 'parkly-2gis-key';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function get2gisKey(): string | null {
  try { const k = localStorage.getItem(KEY); return k && UUID.test(k) ? k : null; } catch { return null; }
}
export function set2gisKey(k: string | null): boolean {
  const v = (k ?? '').trim();
  try {
    if (!v) { localStorage.removeItem(KEY); return true; }
    if (!UUID.test(v)) return false;
    localStorage.setItem(KEY, v.toLowerCase());
    cache.clear();
    return true;
  } catch { return false; }
}
/** Проверка ключа одним коротким запросом (Алматы, 2 точки). */
export async function check2gisKey(k: string): Promise<'ok' | 'bad' | 'offline'> {
  try {
    const r = await twogis(k, 'car', { lat: 43.238, lon: 76.905 }, { lat: 43.2365, lon: 76.9455 }, 'jam', false);
    return r ? 'ok' : 'bad';
  } catch (e) { return (e as Error).message === 'bad-key' ? 'bad' : 'offline'; }
}

const TIMEOUT = 9000;
async function post(url: string, body: unknown): Promise<any> {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), TIMEOUT);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal });
    if (r.status === 401 || r.status === 403) throw new Error('bad-key');
    return await r.json();
  } finally { clearTimeout(t); }
}
async function get(url: string): Promise<any> {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), TIMEOUT);
  try { const r = await fetch(url, { signal: ac.signal }); return await r.json(); } finally { clearTimeout(t); }
}

/** «LINESTRING(76.9 43.2, 76.91 43.21)» → [[lat, lon], …] */
export function parseLine(wkt: string): [number, number][] {
  const m = /\(([^()]*)\)/.exec(wkt);
  if (!m) return [];
  return m[1].split(',').map((p) => p.trim().split(/\s+/).map(Number)).filter((a) => a.length >= 2 && a.every(Number.isFinite)).map(([lon, lat]) => [lat, lon]);
}
const JAMS = new Set(['fast', 'normal', 'slow', 'jam']);

/** Разбор ответа 2ГИС Routing API 7.0: участки манёвров с цветом загруженности + пешие отрезки в начале и конце. */
export function parse2gis(res: any, mode: RouteMode): Route | null {
  const r = res?.result?.[0];
  if (!r) return null;
  const segs: RouteSeg[] = [];
  const addPath = (path: any) => {
    const gs = Array.isArray(path?.geometry) ? path.geometry : path?.geometry ? [path.geometry] : [];
    for (const g of gs) {
      const pts = parseLine(g.selection ?? '');
      if (pts.length >= 2) segs.push({ pts, jam: mode === 'car' && JAMS.has(g.color) ? g.color : null });
    }
  };
  addPath(r.begin_pedestrian_path);
  const steps: Step[] = [];
  for (const m of r.maneuvers ?? []) {
    const before = segs.length;
    addPath(m.outcoming_path);
    const at = segs[before]?.pts[0] ?? segs[segs.length - 1]?.pts.slice(-1)[0];
    if (at) {
      const turn = turn2gis(m);
      const name = (m.outcoming_path?.names ?? [])[0] ?? '';
      steps.push({ at, turn, name, distM: m.outcoming_path?.distance ?? 0, text: stepText(turn, name, mode) });
    }
  }
  addPath(r.end_pedestrian_path);
  return { mode, source: '2gis', durS: r.total_duration ?? 0, distM: r.total_distance ?? 0, segs, steps };
}
/** Все маршруты ответа 2ГИС: основной и альтернативные. */
export function parse2gisAll(res: any, mode: RouteMode): Route[] {
  const out: Route[] = [];
  for (let i = 0; i < (res?.result?.length ?? 0); i++) {
    const r = parse2gis({ result: [res.result[i]] }, mode);
    if (r && r.segs.length) out.push(r);
  }
  return out;
}
function turn2gis(m: any): Turn {
  if (m.type === 'begin') return 'depart';
  if (m.type === 'end') return 'arrive';
  if (/ring/i.test(m.type ?? '') || /ring/i.test(m.icon ?? '')) return 'roundabout';
  const d = String(m.turn_direction ?? m.icon ?? '');
  if (/uturn|u_turn/.test(d)) return 'uturn';
  if (/sharp.*left/.test(d)) return 'sharp-left';
  if (/sharp.*right/.test(d)) return 'sharp-right';
  if (/(slight|keep).*left/.test(d)) return 'slight-left';
  if (/(slight|keep).*right/.test(d)) return 'slight-right';
  if (/left/.test(d)) return 'left';
  if (/right/.test(d)) return 'right';
  return 'straight';
}

// ───────────────────────── манёвры по-русски
const TURN_TEXT: Record<Turn, string> = {
  depart: 'Начните движение', left: 'Поверните налево', right: 'Поверните направо', 'slight-left': 'Держитесь левее',
  'slight-right': 'Держитесь правее', 'sharp-left': 'Резко налево', 'sharp-right': 'Резко направо', straight: 'Продолжайте прямо',
  uturn: 'Развернитесь', roundabout: 'Въезжайте на круговое движение', arrive: 'Вы прибыли',
};
/**
 * Название улицы для подсказки по-русски. В OpenStreetMap Алматы улицы часто подписаны по-казахски:
 * «Достық даңғылы» → «пр. Достык», «Гоголь көшесі» → «ул. Гоголь», «Орбита-1 шағын ауданы» → «мкр. Орбита-1».
 */
const KZ_TYPE: [RegExp, string][] = [
  [/\s+даңғылы$/i, 'пр.'], [/\s+көшесі$/i, 'ул.'], [/\s+шағын ауданы$/i, 'мкр.'], [/\s+тас жолы$/i, 'шоссе'],
  [/\s+бульвары$/i, 'бульвар'], [/\s+алаңы$/i, 'пл.'], [/\s+тұйығы$/i, 'тупик'], [/\s+жолы$/i, 'дорога'],
];
const KZ_CHARS: Record<string, string> = { 'ә': 'а', 'ғ': 'г', 'қ': 'к', 'ң': 'н', 'ө': 'о', 'ұ': 'у', 'ү': 'у', 'һ': 'х', 'і': 'и',
  'Ә': 'А', 'Ғ': 'Г', 'Қ': 'К', 'Ң': 'Н', 'Ө': 'О', 'Ұ': 'У', 'Ү': 'У', 'Һ': 'Х', 'І': 'И' };
export function ruStreet(name: string): string {
  let n = name.trim();
  for (const [re, t] of KZ_TYPE) if (re.test(n)) { n = `${t} ${n.replace(re, '')}`; break; }
  return n.replace(/[әғқңөұүһіӘҒҚҢӨҰҮҺІ]/g, (c) => KZ_CHARS[c] ?? c);
}
export function stepText(turn: Turn, rawName: string, mode: RouteMode = 'car'): string {
  const name = rawName ? ruStreet(rawName) : '';
  if (turn === 'arrive') return mode === 'car' ? 'Вы у парковки' : 'Вы на месте';
  if (turn === 'depart') return name ? `${mode === 'car' ? 'Езжайте' : 'Идите'} по ${name}` : TURN_TEXT.depart;
  return name ? `${TURN_TEXT[turn]} — ${name}` : TURN_TEXT[turn];
}

/** Разбор ответа OSRM (routing.openstreetmap.de): основной маршрут и альтернативы, с манёврами. */
export function parseOsrm(res: any, mode: RouteMode): Route[] {
  const out: Route[] = [];
  for (const r of res?.routes ?? []) {
    const pts = (r.geometry?.coordinates ?? []).map(([lon, lat]: [number, number]) => [lat, lon] as [number, number]);
    if (pts.length < 2) continue;
    const steps: Step[] = [];
    for (const leg of r.legs ?? []) {
      for (const st of leg.steps ?? []) {
        const man = st.maneuver ?? {};
        const turn = turnOsrm(man.type, man.modifier);
        // «new name» / «continue» прямо — не манёвр, а смена названия улицы: в подсказки не берём
        if ((man.type === 'new name' || man.type === 'continue') && turn === 'straight' && steps.length) { steps[steps.length - 1].distM += st.distance ?? 0; continue; }
        const [lon, lat] = man.location ?? [pts[0][1], pts[0][0]];
        steps.push({ at: [lat, lon], turn, name: st.name ?? '', distM: st.distance ?? 0, text: stepText(turn, st.name ?? '', mode) });
      }
    }
    out.push({ mode, source: 'osm', durS: r.duration, distM: r.distance, segs: [{ pts, jam: null }], steps });
  }
  return out;
}
function turnOsrm(type: string, mod: string | undefined): Turn {
  if (type === 'depart') return 'depart';
  if (type === 'arrive') return 'arrive';
  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') return 'roundabout';
  switch (mod) {
    case 'left': return 'left';
    case 'right': return 'right';
    case 'slight left': return 'slight-left';
    case 'slight right': return 'slight-right';
    case 'sharp left': return 'sharp-left';
    case 'sharp right': return 'sharp-right';
    case 'uturn': return 'uturn';
    default: return 'straight';
  }
}

async function twogisAll(key: string, mode: RouteMode, a: LatLon, b: LatLon, traffic: 'jam' | 'statistics', detailed = true, alt = 0): Promise<Route[]> {
  const body: Record<string, unknown> = {
    points: [{ type: 'stop', lon: a.lon, lat: a.lat }, { type: 'stop', lon: b.lon, lat: b.lat }],
    transport: mode === 'car' ? 'driving' : 'walking',
    output: detailed ? 'detailed' : 'summary',
    locale: 'ru',
  };
  if (mode === 'car') { body.route_mode = 'fastest'; body.traffic_mode = traffic; if (alt) body.alternative = alt; }
  const res = await post(`https://routing.api.2gis.com/routing/7.0.0/global?key=${encodeURIComponent(key)}`, body);
  if (res?.status && res.status !== 'OK') {
    if (/key/i.test(res?.message ?? '')) throw new Error('bad-key');
    // альтернативы не поддержаны для этой пары точек или тарифа ключа — повторяем без них
    if (alt) return twogisAll(key, mode, a, b, traffic, detailed, 0);
    return [];
  }
  if (!detailed) { const s = res?.result?.[0]; return s ? [{ mode, source: '2gis', durS: s.duration ?? s.total_duration, distM: s.length ?? s.total_distance, segs: [] }] : []; }
  return parse2gisAll(res, mode);
}
async function twogis(key: string, mode: RouteMode, a: LatLon, b: LatLon, traffic: 'jam' | 'statistics', detailed = true): Promise<Route | null> {
  return (await twogisAll(key, mode, a, b, traffic, detailed))[0] ?? null;
}

/** Адрес запроса OSRM: автомобильный профиль routed-car, пешеходный routed-foot; альтернативы и манёвры. */
export function osrmUrl(mode: RouteMode, a: LatLon, b: LatLon, alternatives = mode === 'car') {
  const prof = mode === 'car' ? 'routed-car' : 'routed-foot';
  return `https://routing.openstreetmap.de/${prof}/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson&steps=true${alternatives ? '&alternatives=2' : ''}`;
}
async function osm(mode: RouteMode, a: LatLon, b: LatLon): Promise<Route[]> {
  return parseOsrm(await get(osrmUrl(mode, a, b)), mode);
}

function crow(a: LatLon, b: LatLon) {
  const k = Math.PI / 180, x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}
/** Без сети: прямая, время — с запасом на повороты (пешком 4,5 км/ч, машина 25 км/ч по городу). */
export function lineRoute(mode: RouteMode, a: LatLon, b: LatLon): Route {
  const d = crow(a, b) * 1.3;
  return { mode, source: 'line', distM: d, durS: d / (mode === 'car' ? 25 / 3.6 : 4.5 / 3.6), segs: [{ pts: [[a.lat, a.lon], [b.lat, b.lon]], jam: null }] };
}

const cache = new Map<string, { at: number; p: Promise<Route[]> }>();
const TTL = 10 * 60_000; // экономим лимит демо-ключа 2ГИС
const r4 = (x: number) => x.toFixed(4);

/**
 * Маршруты с кэшем на 10 минут: 2ГИС (если есть ключ) → OSRM → прямая.
 * Для машины — основной и до двух альтернативных, первый в списке — быстрейший.
 */
export function getRoutes(mode: RouteMode, a: LatLon, b: LatLon, opts: { fresh?: boolean } = {}): Promise<Route[]> {
  const key = get2gisKey();
  const id = `${mode}:${key ? 'g' : 'o'}:${r4(a.lat)},${r4(a.lon)}:${r4(b.lat)},${r4(b.lon)}`;
  const hit = cache.get(id);
  if (!opts.fresh && hit && Date.now() - hit.at < TTL) return hit.p;
  const p = (async (): Promise<Route[]> => {
    if (key) {
      try {
        const [now, usual] = await Promise.all([
          twogisAll(key, mode, a, b, 'jam', true, mode === 'car' ? 2 : 0),
          mode === 'car' ? twogis(key, mode, a, b, 'statistics', false).catch(() => null) : Promise.resolve(null),
        ]);
        if (now.length) return byTime(now).map((r, i) => (i === 0 ? { ...r, usualS: usual?.durS } : r));
      } catch { /* ключ не подошёл или нет сети — пробуем OSM */ }
    }
    try { const o = await osm(mode, a, b); if (o.length) return byTime(o); } catch { /* нет сети */ }
    return [lineRoute(mode, a, b)];
  })();
  cache.set(id, { at: Date.now(), p });
  p.then((r) => { if (r[0]?.source === 'line') cache.delete(id); }, () => cache.delete(id));
  return p;
}
const byTime = (rs: Route[]) => [...rs].sort((x, y) => x.durS - y.durS);

/** Один (лучший) маршрут — как раньше. */
export function getRoute(mode: RouteMode, a: LatLon, b: LatLon): Promise<Route> {
  return getRoutes(mode, a, b).then((r) => r[0]);
}

export const fmtDur = (s: number) => {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60 ? `${m % 60} мин` : ''}`.trim();
};
export const JAM_COLOR: Record<string, string> = { fast: '#2FB36B', normal: '#9BCB3C', slow: '#F5A623', jam: '#E8473C' };
/** Доля пути по загруженности — для полоски «свободно / плотно / пробка». */
export function jamShare(r: Route): Record<'fast' | 'normal' | 'slow' | 'jam', number> {
  const acc = { fast: 0, normal: 0, slow: 0, jam: 0 };
  let total = 0;
  for (const s of r.segs) {
    let d = 0;
    for (let i = 1; i < s.pts.length; i++) d += crow({ lat: s.pts[i - 1][0], lon: s.pts[i - 1][1] }, { lat: s.pts[i][0], lon: s.pts[i][1] });
    total += d;
    if (s.jam) acc[s.jam] += d;
  }
  if (total > 0) for (const k of Object.keys(acc) as (keyof typeof acc)[]) acc[k] /= total;
  return acc;
}
