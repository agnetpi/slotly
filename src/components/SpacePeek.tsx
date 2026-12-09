// Краткая сводка по местам в карточке парковки: сколько свободно, забронировано, занято — и вход в схему.
import { useMemo } from 'react';
import type { Lot } from '../data/places';
import { MIN, fmtTime } from '../engine/time';
import { useSpaceStates } from '../slotly/useSpaces';
import { SOURCE_LABEL } from '../slotly/spaces';
import { useT } from '../i18n';
import { Icon } from './Icon';

export function SpacePeek({ lot, eta, durationMin, onOpen }: { lot: Lot; eta: number; durationMin: number; onOpen: () => void }) {
  const t = useT();
  const start = Math.ceil(eta / (15 * MIN)) * 15 * MIN;
  const at = useMemo(() => ({ start, end: start + durationMin * MIN }), [start, durationMin]);
  const { states, loading } = useSpaceStates(lot, at);
  const all = [...states.values()];
  const n = (st: string) => all.filter((v) => v.state === st).length;
  const total = all.length || 1;
  const src = all[0];
  const parts: [string, number][] = [['free', n('free')], ['booked', n('booked')], ['occupied', n('occupied')], ['conflict', n('conflict')]];
  return (
    <section className="peek">
      <div className="peek__top">
        <div>
          <small>Места к {fmtTime(start)}</small>
          <b className="num">{loading ? '…' : `${n('free')} ${t('state.free').toLowerCase()}`}</b>
        </div>
        <button className="btn btn--soft btn--sm" onClick={onOpen}><Icon name="map" size={16} /> Схема мест</button>
      </div>
      <div className="peek__bar" aria-hidden="true">
        {parts.map(([k, v]) => v ? <i key={k} className={`peek__seg peek__seg--${k}`} style={{ flexGrow: v / total }} /> : null)}
      </div>
      <p className="peek__legend small">
        {parts.map(([k, v]) => <span key={k}><i className={`sp sp--${k}`} />{t(`state.${k}` as 'state.free')} <b className="num">{v}</b></span>)}
      </p>
      {src && <p className="muted small">Источник: {SOURCE_LABEL[src.source]}{src.updatedAt ? `, обновлено ${fmtTime(src.updatedAt)}` : ''}.</p>}
    </section>
  );
}
