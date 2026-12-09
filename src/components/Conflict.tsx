// Защита пользователя при конфликте: место оплачено, но его занял другой автомобиль до прибытия владельца.
import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { LOT_BY_ID } from '../data/places';
import { tenge } from '../engine/pricing';
import { fmtTime } from '../engine/time';
import { fmtDist } from '../engine/geo';
import { BookingError, callOperator, findAlternatives, moveBooking, requestRefund, type Alternative } from '../slotly/backend';
import { useT } from '../i18n';
import { Modal } from './Modal';
import { Icon } from './Icon';
import { TipCard } from './Guide';
import { STEP_TIPS } from '../slotly/tips';

export function ConflictSheet({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const t = useT();
  const b = useStore((s) => s.bookings.find((x) => x.id === bookingId));
  const [alts, setAlts] = useState<Alternative[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (b) setAlts(findAlternatives(b)); }, [bookingId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!b) return null;
  const lot = LOT_BY_ID[b.lotId];
  const open = b.conflict?.status === 'open';

  const act = async (key: string, fn: () => Promise<unknown>, after?: string) => {
    setBusy(key); setMsg(null);
    try { await fn(); if (after) setMsg(after); if (key !== 'op') onClose(); }
    catch (e) { setMsg(e instanceof BookingError && e.code === 'SLOT_TAKEN' ? 'Это место только что заняли — выберите другое.' : (e as Error).message); setAlts(findAlternatives(b)); }
    finally { setBusy(null); }
  };

  return (
    <Modal onClose={onClose} label={t('conflict.title')} wide>
      <div className="conflict">
        <div className="conflict__hero" aria-hidden="true"><ConflictArt label={b.spaceLabel ?? ''} /></div>
        <h2 className="modal__title">{t('conflict.title')}</h2>
        <p className="muted">{lot.name}, место <b>{b.spaceLabel}</b>, бронь <span className="num">{b.ref ?? b.code}</span>, {fmtTime(b.arriveAt)}–{fmtTime(b.endAt)}.</p>
        <TipCard tip={STEP_TIPS.conflict} />
        {open ? <p>{t('conflict.lead')}</p> : <div className="banner banner--ok"><Icon name="check" size={18} /><span>Конфликт решён.</span></div>}
        {msg && <div className="banner banner--info" role="status"><Icon name="info" size={18} /><span>{msg}</span></div>}

        {open && (
          <>
            <h3>{t('conflict.alts')}</h3>
            {alts && alts.length === 0 && <p className="muted small">{t('conflict.none')}</p>}
            <ul className="alts">
              {alts?.map((a) => (
                <li key={a.space.id}>
                  <span className="spacechip">{a.space.label}</span>
                  <span className="alts__body">
                    <b>{a.lot.id === lot.id ? 'Эта же парковка' : a.lot.short}</b>
                    <small>{a.lot.id === lot.id ? 'без доплаты' : `${fmtDist(a.distM)} · ${a.price ? tenge(a.price) : 'бесплатно'}`}</small>
                  </span>
                  <button className="btn btn--primary btn--sm" disabled={!!busy} onClick={() => act(a.space.id, () => moveBooking(b.id, a))}>
                    {busy === a.space.id ? <span className="spin" /> : t('conflict.move')}
                  </button>
                </li>
              ))}
            </ul>
            <div className="conflict__actions">
              <button className="btn btn--ghost" disabled={!!busy || b.conflict?.operatorRequested} onClick={() => act('op', () => callOperator(b.id), 'Заявка оператору отправлена (демо). Номер брони: ' + (b.ref ?? b.code))}>
                <Icon name="info" size={18} /> {b.conflict?.operatorRequested ? 'Оператор уведомлён' : t('conflict.operator')}
              </button>
              <button className="btn btn--ghost btn--danger" disabled={!!busy} onClick={() => act('refund', () => requestRefund(b.id))}>
                <Icon name="wallet" size={18} /> {t('conflict.refund')}{b.paid?.amount ? ` · ${tenge(b.paid.amount)}` : ''}
              </button>
            </div>
            <p className="note">Демо-режим: оператор и платёжная система не подключены — заявка и возврат фиксируются в приложении, деньги не списывались. Для реального запуска нужны договор с оператором парковки и интеграция с платёжной системой.</p>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Небольшая иллюстрация: ваше место и чужая машина на нём. */
function ConflictArt({ label }: { label: string }) {
  return (
    <svg viewBox="0 0 200 110" width="200" height="110">
      <rect x="40" y="8" width="120" height="94" rx="14" fill="var(--cream)" />
      <path d="M58 16v78M142 16v78" stroke="var(--cobalt)" strokeWidth="5" strokeLinecap="round" strokeDasharray="10 9" />
      <text x="100" y="30" textAnchor="middle" fontFamily="var(--f-display)" fontWeight="600" fontSize="14" fill="var(--cobalt)">{label}</text>
      <g transform="translate(70 42)">
        <rect x="0" y="10" width="60" height="26" rx="10" fill="var(--brown)" />
        <path d="M10 12 18 0h24l8 12Z" fill="var(--brown)" />
        <rect x="18" y="3" width="24" height="9" rx="3" fill="var(--cream)" />
        <circle cx="14" cy="38" r="7" fill="var(--charcoal)" /><circle cx="46" cy="38" r="7" fill="var(--charcoal)" />
      </g>
      <circle cx="166" cy="22" r="14" fill="#E2554F" />
      <path d="M166 14v10M166 28v2" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}
