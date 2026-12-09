// Поездка по маршруту после «Начать маршрут»: следующий манёвр, сколько осталось, перестроение при съезде,
// прибытие к парковке и переход к пешему маршруту до здания.
import { useEffect, useRef } from 'react';
import { useNav } from '../route/navStore';
import { pointAt, inDist } from '../route/nav';
import { getRoutes, fmtDur, type Turn } from '../route/route';
import { useMap } from '../mapState';
import { useStore } from '../store';
import { useRoute } from './RoutePanel';
import { fmtDist } from '../engine/geo';
import { fmtTime } from '../engine/time';
import { checkIn } from '../slotly/backend';
import { Icon } from './Icon';
import { TipCard } from './Guide';
import { STEP_TIPS } from '../slotly/tips';

const ANGLE: Partial<Record<Turn, number>> = { straight: 0, 'slight-right': 45, right: 90, 'sharp-right': 135, 'slight-left': -45, left: -90, 'sharp-left': -135, depart: 0, arrive: 0 };

export function TurnIcon({ turn, size = 40 }: { turn: Turn; size?: number }) {
  if (turn === 'uturn') return <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true"><path d="M26 34V16a8 8 0 0 0-16 0v4" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" /><path d="M3 18l7 8 7-8Z" fill="currentColor" /></svg>;
  if (turn === 'roundabout') return <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="8" fill="none" stroke="currentColor" strokeWidth="4.5" /><path d="M20 36v-8M28 20h8" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" /><path d="M31 14l7 6-7 6Z" fill="currentColor" /></svg>;
  if (turn === 'arrive') return <Icon name="pin" size={size} />;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" style={{ transform: `rotate(${ANGLE[turn] ?? 0}deg)` }}>
      <path d="M20 36V10" stroke="currentColor" strokeWidth="5" strokeLinecap="round" /><path d="M10 16 20 4l10 12Z" fill="currentColor" />
    </svg>
  );
}

export function NavPanel() {
  const nav = useNav();
  const geo = useMap((s) => s.geo);
  const simNow = useStore((s) => s.sim.now);
  const destination = useStore((s) => s.destination);
  const booking = useStore((s) => s.bookings.find((b) => b.status === 'active' && b.lotId === nav.lotId && b.spaceId && !b.checkedInAt));
  const pushNotice = useStore((s) => s.pushNotice);
  const lastReroute = useRef(0);
  // демо-поездка идёт быстрее реальной — время прибытия фиксируем по плану на старте (и после перестроения)
  const plannedEta = useRef<{ route: unknown; at: number } | null>(null);
  if (nav.route && plannedEta.current?.route !== nav.route) plannedEta.current = { route: nav.route, at: simNow + nav.route.durS * 1000 };

  // настоящая поездка: следим за геопозицией
  useEffect(() => {
    if (!nav.active || nav.sim) return;
    const stop = useMap.getState().watch();
    return stop;
  }, [nav.active, nav.sim]);
  useEffect(() => {
    if (!nav.active || nav.sim || geo.status !== 'ok' || geo.lat == null) return;
    useNav.getState().setPos([geo.lat, geo.lon!], geo.acc ?? 0);
  }, [nav.active, nav.sim, geo.lat, geo.lon, geo.acc, geo.status]);

  // демо-поездка: движение по маршруту в 8 раз быстрее реального, чтобы увидеть манёвры и прибытие
  useEffect(() => {
    if (!nav.active || !nav.sim || nav.arrived) return;
    const t = setInterval(() => {
      const s = useNav.getState();
      if (!s.route || !s.line || !s.prog) return;
      const speed = Math.max(12, (s.line.total / Math.max(1, s.route.durS)) * 8);
      s.setPos(pointAt(s.line, s.prog.along + speed * 0.8));
    }, 800);
    return () => clearInterval(t);
  }, [nav.active, nav.sim, nav.arrived]);

  // съехали с маршрута — перестраиваем от текущего места (не чаще раза в 15 секунд)
  useEffect(() => {
    if (!nav.active || nav.sim || nav.rerouting || nav.offCount < 2 || !nav.pos || !nav.line) return;
    if (Date.now() - lastReroute.current < 15_000) return;
    lastReroute.current = Date.now();
    const end = nav.line.pts[nav.line.pts.length - 1];
    const from = { lat: nav.pos[0], lon: nav.pos[1] };
    useNav.getState().setRerouting(true);
    getRoutes('car', from, { lat: end[0], lon: end[1] }, { fresh: true }).then((rs) => {
      if (!useNav.getState().active || !rs[0]) { useNav.getState().setRerouting(false); return; }
      useNav.getState().replaceRoute(rs[0]);
      useRoute.getState().set({ car: rs[0], alts: rs });
      pushNotice({ kind: 'info', title: 'Маршрут перестроен', text: `${fmtDur(rs[0].durS)} · ${fmtDist(rs[0].distM)} от текущего места` });
    }, () => useNav.getState().setRerouting(false));
  }, [nav.active, nav.sim, nav.offCount, nav.rerouting]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!nav.active || !nav.route) return null;
  const p = nav.prog;
  const eta = nav.sim ? plannedEta.current!.at : Date.now() + (p?.leftS ?? nav.route.durS) * 1000;
  const hasDest = !!destination && destination.kind !== 'city';

  const walkOn = () => {
    useNav.getState().stop();
    useRoute.getState().set({ mode: 'walk' });
    pushNotice({ kind: 'info', title: 'Пеший маршрут', text: hasDest ? `От парковки до «${destination!.name}»` : 'От вас до парковки' });
  };

  if (nav.arrived) {
    return (
      <div className="navtop navtop--arrive" role="status">
        <span className="navtop__ic"><Icon name="check" size={30} /></span>
        <div className="navtop__txt">
          <b>Вы у парковки</b>
          <small>{nav.lotName}{nav.sim ? ' · демо-поездка' : ''}</small>
        </div>
        <div className="navtop__acts">
          <button className="btn btn--primary btn--sm" onClick={walkOn}><Icon name="walk" size={16} /> {hasDest ? `Пешком до «${destination!.name}»` : 'Пеший маршрут'}</button>
          {booking && <button className="btn btn--soft btn--sm" onClick={() => { void checkIn(booking.id); pushNotice({ kind: 'success', title: 'Отмечено: вы на месте', text: `Место ${booking.spaceLabel}` }); }}>Я на месте · {booking.spaceLabel}</button>}
          <button className="btn btn--ghost btn--sm" onClick={() => useNav.getState().stop()}>Готово</button>
        </div>
        <TipCard tip={STEP_TIPS.arrive} />
      </div>
    );
  }

  return (
    <>
      <div className="navtop" role="status" aria-live="polite">
        <span className="navtop__ic">{nav.rerouting ? <span className="spin" /> : <TurnIcon turn={p?.next?.turn ?? 'straight'} />}</span>
        <div className="navtop__txt">
          {nav.rerouting ? <b>Перестраиваю маршрут…</b> : (
            <>
              <b>{p?.next ? inDist(p.toNextM) : 'Прямо до парковки'}</b>
              <small>{p?.next?.text ?? nav.lotName}</small>
            </>
          )}
        </div>
      </div>
      <div className="navbot">
        <div className="navbot__left">
          <b className="num">{fmtDur(p?.leftS ?? nav.route.durS)}</b>
          <small className="num">{fmtDist(p?.leftM ?? nav.route.distM)} · прибытие {fmtTime(eta)}</small>
          {nav.sim && <small className="navbot__sim">Демо-поездка: геопозиция не определена, движение симулируется</small>}
          {!nav.sim && p?.offRoute && <small className="navbot__sim">Вы в стороне от маршрута: {Math.round(p.off)} м</small>}
        </div>
        <button className={`icon-btn icon-btn--bar ${nav.follow ? 'is-on' : ''}`} onClick={() => useNav.getState().setFollow(true)} aria-label="Вернуться к моему местоположению">
          <Icon name="locate" size={22} />
        </button>
        <button className="btn btn--ghost btn--sm" onClick={() => useNav.getState().stop()}>Завершить</button>
      </div>
    </>
  );
}
