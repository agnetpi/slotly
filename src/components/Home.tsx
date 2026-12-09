import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { DESTINATIONS, LOT_BY_ID, destToPlace } from '../data/places';
import { SCENARIOS } from '../engine/scenarios';
import { fmtDow, fmtTime } from '../engine/time';
import { useMap } from '../mapState';
import { Icon } from './Icon';
import { indexSync, loadIndex, type CatalogIndex } from '../catalog/data';
import { cityPlace } from '../catalog/geo';
import { CarSection } from './Car';
import { HeroArt, Logo } from './Brand';
import { useT } from '../i18n';

const QUICK = ['dostyk-plaza', 'esentai', 'mega', 'green-bazaar', 'opera', 'arbat'];
const CITIES = ['Астана', 'Шымкент', 'Караганда', 'Актобе', 'Атырау', 'Усть-Каменогорск', 'Павлодар', 'Костанай'];
const n = (x: number) => x.toLocaleString('ru-RU').replace(/,/g, ' ');

export function Home({ onDemo, onCoverage, onAsk, onEvent, onAI, onTry }: { onDemo: () => void; onCoverage: () => void; onAsk: () => void; onEvent: () => void; onAI: () => void; onTry: () => void }) {
  const t = useT();
  const setDestination = useStore((s) => s.setDestination);
  const recent = useStore((s) => s.recent);
  const bookings = useStore((s) => s.bookings);
  const setTab = useStore((s) => s.setTab);
  const now = useStore((s) => s.sim.now);
  const scenarioId = useStore((s) => s.sim.scenarioId);
  const sc = SCENARIOS.find((s) => s.id === scenarioId);
  const [ix, setIx] = useState<CatalogIndex | null>(indexSync());
  useEffect(() => { if (!ix) loadIndex().then(setIx, () => {}); }, [ix]);
  const next = bookings.filter((b) => b.status === 'active').sort((a, b) => a.arriveAt - b.arriveAt)[0];
  const focusSearch = () => { const q = document.getElementById('q') as HTMLInputElement | null; q?.focus(); };
  const nearMe = async () => {
    await useMap.getState().locate({ fly: false });
    const g = useMap.getState().geo;
    if (g.status === 'ok' && g.lat != null) setDestination({ id: `me:${g.lat.toFixed(4)},${g.lon!.toFixed(4)}`, name: t('home.near'), address: 'Ваше местоположение', lat: g.lat, lon: g.lon!, kind: 'point' });
    else useStore.getState().pushNotice({ kind: 'info', title: 'Не удалось определить, где вы', text: 'Разрешите SLOTLY доступ к геолокации или напишите место в «Куда едем?».' });
  };
  return (
    <div className="home">
      <section className="hero hero--compact">
        <div className="hero__text">
          <span className="hero__brand"><Logo size={28} /> <b className="wordmark">SLOTLY</b></span>
          <h1 className="slogan">{t('app.tagline')}</h1>
        </div>
        <HeroArt />
      </section>

      {next && (
        <button className="nextbk" onClick={() => setTab('trips')}>
          <span className="nextbk__space"><small>{t('book.space')}</small><b>{next.spaceLabel ?? 'P'}</b></span>
          <span className="nextbk__txt"><small>{t('home.next')}</small><b>{LOT_BY_ID[next.lotId]?.short}</b>
            <span className="num">{fmtDow(next.arriveAt)}, {fmtTime(next.arriveAt)}–{fmtTime(next.endAt)}{next.conflict?.status === 'open' ? ' · конфликт!' : ''}</span></span>
          <Icon name="back" size={18} className="nextbk__go" />
        </button>
      )}

      <button className="where" onClick={focusSearch}>
        <Icon name="search" size={22} />
        <span><b>{t('home.where')}</b><small>{t('home.whereHint')}</small></span>
      </button>

      <div className="tiles">
        <button className="tile" onClick={() => void nearMe()}><Icon name="locate" size={24} /><b>{t('home.near')}</b><small>{t('home.nearHint')}</small></button>
        <button className="tile" onClick={onAsk}><Icon name="mic" size={24} /><b>{t('home.ask')}</b><small>{t('home.askHint')}</small></button>
        <button className="tile" onClick={() => setTab('saved')}><Icon name="car" size={24} /><b>{t('home.car')}</b><small>{t('home.carHint')}</small></button>
        <button className="tile" onClick={() => setTab('trips')}><Icon name="ticket" size={24} /><b>{t('home.mine')}</b><small>{t('home.mineHint')}</small></button>
      </div>

      <CarSection compact />

      <div className="home__group">
        <small className="muted">{t('home.popular')}</small>
        <div className="chips" aria-label={t('home.popular')}>
          {QUICK.map((id) => {
            const d = DESTINATIONS.find((x) => x.id === id)!;
            return <button key={id} className="chip" onClick={() => setDestination(destToPlace(d))}>{d.name}</button>;
          })}
        </div>
      </div>
      {recent.length > 0 && (
        <div className="home__group">
          <small className="muted">Недавние</small>
          <div className="chips">{recent.slice(0, 3).map((p) => <button key={p.id} className="chip chip--ghost" onClick={() => setDestination(p)}>{p.name}</button>)}</div>
        </div>
      )}

      <button className="try" onClick={onTry}>
        <span className="try__play" aria-hidden="true">▶</span>
        <span><b>{t('home.try')}</b><small>{t('home.tryHint')}</small></span>
      </button>

      <details className="more">
        <summary>{t('home.more')}</summary>
        <div className="more__body">
          <div className="chips">
            <button className="chip chip--ghost" onClick={onAI}>Как работает ИИ</button>
            <button className="chip chip--ghost" onClick={onEvent}>После мероприятия · симуляция</button>
          </div>
          {ix && (
            <div className="home__group">
              <small className="muted">Другие города — каталог OpenStreetMap</small>
              <div className="chips" aria-label="Города">
                {CITIES.map((name) => {
                  const c = ix.cities.filter((x) => x.ru === name).sort((a, b) => b.lots - a.lots)[0];
                  return c ? <button key={name} className="chip chip--ghost" onClick={() => setDestination(cityPlace(c))}>{c.ru} <span className="muted">{n(c.lots)}</span></button> : null;
                })}
              </div>
              <button className="demo-note demo-note--cat" onClick={onCoverage}>
                <b>Каталог: {n(ix.stats.lots)} парковок в {n(ix.cities.filter((c) => c.lots).length)} населённых пунктах.</b>
                <span>Покрытие по областям и городам, источник и дата выгрузки</span>
              </button>
            </div>
          )}
          <button className="demo-note" onClick={onDemo}>
            <b>Демо-режим, {fmtDow(now, true)}{sc ? `: ${sc.hint.toLowerCase()}` : ''}.</b>
            <span>Загрузка, цены и брони у парковок Алматы — симуляция. Время и сценарии — по кнопке с часами.</span>
          </button>
        </div>
      </details>
    </div>
  );
}
