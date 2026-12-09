// Маршрут в карточке парковки, как в 2ГИС: «На машине» — основной режим, открывается первым (от вас до въезда,
// с альтернативами и кнопкой «Начать маршрут»); «Пешком» — отдельно (от парковки до входа в здание).
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { getRoutes, fmtDur, jamShare, JAM_COLOR, get2gisKey, set2gisKey, check2gisKey, type Route, type RouteMode } from '../route/route';
import { altLabel } from '../route/nav';
import { useNav } from '../route/navStore';
import { useMap } from '../mapState';
import { useStore } from '../store';
import { ALMATY_BOUNDS, type Place } from '../data/places';
import { fmtDist } from '../engine/geo';
import { fmtTime } from '../engine/time';
import { Icon } from './Icon';
import { TipCard } from './Guide';
import { STEP_TIPS } from '../slotly/tips';

/** Что сейчас нарисовано на карте: маршруты для выбранной парковки. car — выбранный автомобильный, alts — все варианты. */
interface RouteView {
  lotId: string | null; car: Route | null; alts: Route[]; walk: Route | null; mode: RouteMode;
  set: (p: Partial<Omit<RouteView, 'set'>>) => void;
}
export const useRoute = create<RouteView>()((set) => ({ lotId: null, car: null, alts: [], walk: null, mode: 'car', set: (p) => set(p) }));

const inAlmaty = (p: { lat: number; lon: number }) => p.lat > ALMATY_BOUNDS.south && p.lat < ALMATY_BOUNDS.north && p.lon > ALMATY_BOUNDS.west && p.lon < ALMATY_BOUNDS.east;
const SRC: Record<Route['source'], string> = {
  '2gis': '2ГИС', osm: 'OpenStreetMap (автомобильный граф OSRM), без пробок', line: 'по прямой — нет сети',
};
const SRC_WALK: Record<Route['source'], string> = { '2gis': '2ГИС', osm: 'OpenStreetMap, пешеходные пути', line: 'по прямой — нет сети' };

interface Props { lotId: string; lotName?: string; lot: { lat: number; lon: number; entr?: [number, number] | null }; dest: Place | null }

export function RoutePanel({ lotId, lotName, lot, dest }: Props) {
  const geo = useMap((s) => s.geo);
  const origin = useStore((s) => s.origin);
  const simNow = useStore((s) => s.sim.now);
  const { mode, car, alts, walk, set } = useRoute();
  const navActive = useNav((s) => s.active && s.lotId === lotId);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(0);
  const target = lot.entr ? { lat: lot.entr[0], lon: lot.entr[1] } : lot;
  const hasDest = !!dest && dest.kind !== 'city';
  const me = geo.status === 'ok' && geo.lat != null ? { lat: geo.lat, lon: geo.lon! } : null;
  // откуда едем: ваша геопозиция; пока её нет — в демо Алматы демо-точка отправления; в другом городе — просим геопозицию
  const from = me ? { ...me, me: true } : inAlmaty(lot) ? { lat: origin.lat, lon: origin.lon, me: false } : null;
  // пешком: от парковки до места назначения; без него — от вас до парковки
  const walkFrom = hasDest ? lot : me, walkTo = hasDest ? dest! : lot;

  // выбрали парковку — сначала автомобильный маршрут
  useEffect(() => { set({ lotId, car: null, alts: [], walk: null, mode: 'car' }); }, [lotId]); // eslint-disable-line react-hooks/exhaustive-deps
  // маршрут строится от вас: один раз спрашиваем геопозицию, карту при этом не двигаем
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || geo.status !== 'idle') return;
    asked.current = true;
    void useMap.getState().locate({ fly: false });
  }, [lotId, geo.status]);

  // «На машине»: основной и альтернативные маршруты по автомобильным дорогам
  useEffect(() => {
    if (mode !== 'car' || !from) return;
    let live = true;
    setBusy(true);
    getRoutes('car', from, target, { fresh: fresh > 0 })
      .then((rs) => live && set({ alts: rs, car: rs[0] ?? null }))
      .finally(() => live && setBusy(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, lotId, from?.lat.toFixed(4), from?.lon.toFixed(4), target.lat, target.lon, fresh]);
  // «Пешком»: с местом назначения — сразу (время видно на вкладке), без него — когда открыли вкладку
  useEffect(() => {
    if (!walkFrom || (!hasDest && mode !== 'walk')) return;
    let live = true;
    getRoutes('walk', walkFrom, walkTo).then((rs) => live && set({ walk: rs[0] ?? null }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lotId, dest?.id, mode, walkFrom?.lat, walkFrom?.lon]);
  useEffect(() => () => useRoute.setState({ lotId: null, car: null, alts: [], walk: null }), [lotId]);

  const r = mode === 'car' ? car : walk;
  const openKey = () => { useStore.getState().setTab('saved'); setTimeout(() => document.getElementById('traffic-key')?.scrollIntoView({ block: 'center' }), 250); };
  const share = r && r.mode === 'car' && r.source === '2gis' ? jamShare(r) : null;
  const extra = r && r.usualS != null ? Math.round((r.durS - r.usualS) / 60) : 0;
  const clock = from?.me ? Date.now() : simNow;
  const best = alts[0];

  const startNav = () => {
    if (!car) return;
    useNav.getState().start({ route: car, lotId, lotName: lotName ?? 'парковка', sim: !from?.me || car.source === 'line' });
  };
  const rebuild = async () => {
    if (!me) await useMap.getState().locate({ fly: false });
    setFresh((n) => n + 1);
  };

  return (
    <section className="route" aria-label="Маршрут">
      <div className="route__tabs" role="tablist">
        <button role="tab" aria-selected={mode === 'car'} className={mode === 'car' ? 'on' : ''} onClick={() => set({ mode: 'car' })}>
          <Icon name="car" size={18} /> На машине{car ? <b>{fmtDur(car.durS)}</b> : null}
        </button>
        <button role="tab" aria-selected={mode === 'walk'} className={mode === 'walk' ? 'on' : ''} onClick={() => set({ mode: 'walk' })}>
          <Icon name="walk" size={18} /> Пешком{walk ? <b>{fmtDur(walk.durS)}</b> : null}
        </button>
      </div>
      {mode === 'car' && !from && (
        <div className="route__body">
          <p className="muted small">Чтобы построить маршрут на машине, нужна ваша геопозиция.</p>
          <button className="btn btn--dark btn--sm" onClick={() => void useMap.getState().locate({ fly: false })}><Icon name="locate" size={16} /> Определить, где я</button>
        </div>
      )}
      {mode === 'walk' && !walkFrom && (
        <div className="route__body">
          <p className="muted small">Покажу, сколько идти от вас до парковки — нужна геопозиция. Или выберите место назначения: путь от парковки до входа.</p>
          <button className="btn btn--dark btn--sm" onClick={() => void useMap.getState().locate({ fly: false })}><Icon name="locate" size={16} /> Определить, где я</button>
        </div>
      )}
      {((mode === 'car' && from) || (mode === 'walk' && walkFrom)) && (
        <div className="route__body">
          {!r && (busy || mode === 'walk') && <p className="muted small">Строю маршрут…</p>}
          {r && (
            <>
              <p className="route__main"><b>{fmtDur(r.durS)}</b> · <span className="num">{fmtDist(r.distM)}</span>
                {mode === 'car' && <span className="route__eta">прибытие в {fmtTime(clock + r.durS * 1000)}</span>}
                {mode === 'car' && r.source === '2gis' && <span className="route__live">с пробками сейчас</span>}</p>
              <p className="muted small">
                {mode === 'car'
                  ? `${from?.me ? 'От вас' : `От «${origin.name}» (демо-старт: геопозиция не определена)`} до ${lot.entr ? 'въезда на парковку' : 'парковки'}, по автомобильным дорогам`
                  : hasDest ? `От парковки до «${dest!.name}» по тротуарам` : `От вас до ${lot.entr ? 'въезда парковки' : 'парковки'} пешком, по тротуарам`}
                {r.usualS != null && Math.abs(extra) >= 1 ? ` · обычно в это время ${fmtDur(r.usualS)}${extra > 0 ? `, пробки +${extra} мин` : ''}` : ''}
              </p>
              {share && (
                <>
                  <div className="route__jam" aria-label="Загруженность по пути">
                    {(['fast', 'normal', 'slow', 'jam'] as const).map((k) => share[k] > 0.005 && <i key={k} style={{ width: `${share[k] * 100}%`, background: JAM_COLOR[k] }} />)}
                  </div>
                  <p className="route__legend small"><span><i style={{ background: JAM_COLOR.fast }} />свободно</span><span><i style={{ background: JAM_COLOR.slow }} />плотно</span><span><i style={{ background: JAM_COLOR.jam }} />пробка</span></p>
                </>
              )}
              {mode === 'car' && alts.length > 1 && (
                <div className="route__alts" role="radiogroup" aria-label="Варианты маршрута">
                  {alts.map((a, i) => (
                    <button key={i} role="radio" aria-checked={a === car} className={a === car ? 'on' : ''} onClick={() => set({ car: a })}>
                      <b>{fmtDur(a.durS)}</b><span className="num">{fmtDist(a.distM)}</span><small>{altLabel(a, best)}</small>
                    </button>
                  ))}
                </div>
              )}
              {mode === 'car' && (
                <div className="row route__go">
                  <button className="btn btn--primary btn--grow" onClick={startNav} disabled={navActive}>
                    <Icon name="route" size={18} /> {navActive ? 'Маршрут идёт' : 'Начать маршрут'}
                  </button>
                  <button className="btn btn--ghost btn--sm" onClick={() => void rebuild()} disabled={busy} aria-label="Перестроить маршрут от текущего места">
                    <Icon name="locate" size={16} /> {busy ? 'Строю…' : 'Перестроить'}
                  </button>
                </div>
              )}
              {mode === 'car' && <TipCard tip={STEP_TIPS.nav} />}
              <p className="route__src small muted">Маршрут: {mode === 'car' ? SRC[r.source] : SRC_WALK[r.source]}{r.source === '2gis' && mode === 'car' ? ', пробки сейчас' : ''}.
                {mode === 'car' && !from?.me && ' Без геопозиции «Начать маршрут» покажет демо-поездку.'}</p>
              {mode === 'car' && !get2gisKey() && <div className="row"><button className="btn btn--dark btn--sm" onClick={openKey}>Включить пробки 2ГИС</button></div>}
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** Ключ 2ГИС: хранится только на телефоне. Без ключа маршруты строятся по OpenStreetMap, без пробок. */
export function TrafficKeySection() {
  const [has, setHas] = useState(!!get2gisKey());
  const [val, setVal] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const v = val.trim();
    if (!set2gisKey(v)) { setMsg('Это не похоже на ключ 2ГИС: нужен вид xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.'); return; }
    setBusy(true); setMsg('Проверяю ключ…');
    const r = await check2gisKey(v);
    setBusy(false);
    if (r === 'bad') { set2gisKey(null); setHas(false); setMsg('2ГИС не принял ключ. Проверьте, что в нём включён Routing API.'); return; }
    setHas(true); setVal('');
    setMsg(r === 'ok' ? 'Готово: маршруты на машине — с пробками 2ГИС.' : 'Ключ сохранён. Проверить не удалось — нет сети.');
  };
  return (
    <div className="appinfo" id="traffic-key">
      <p><b>Пробки 2ГИС</b> <span className={`tag ${has ? 'tag--on' : 'tag--off'}`}>{has ? 'включены' : 'выключены'}</span></p>
      <p className="muted small">Маршрут на машине с учётом пробок сейчас. Ключ хранится только на этом телефоне; в 2ГИС уходят лишь точки маршрута.</p>
      {has ? (
        <div className="row"><button className="btn btn--ghost btn--sm" onClick={() => { set2gisKey(null); setHas(false); setMsg('Ключ удалён. Маршруты — по OpenStreetMap, без пробок.'); }}>Удалить ключ</button></div>
      ) : (
        <div className="row">
          <input className="car__note" value={val} onChange={(e) => setVal(e.target.value)} placeholder="Ключ API 2ГИС" aria-label="Ключ API 2ГИС" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <button className="btn btn--dark btn--sm" onClick={save} disabled={busy || !val.trim()}>Сохранить</button>
        </div>
      )}
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}
