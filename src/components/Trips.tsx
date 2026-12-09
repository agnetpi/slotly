// «Мои брони»: активные брони с местом, адресом, временем, ценой, статусом и номером; отмена по правилам парковки;
// «Место занято» → конфликт; история и расходы за месяц (как в SLOTLY).
import { useState } from 'react';
import { useStore } from '../store';
import { LOT_BY_ID } from '../data/places';
import { tenge } from '../engine/pricing';
import { fmtTime, fmtDate, fmtDur, fmtDow, parts } from '../engine/time';
import type { Booking } from '../engine/model';
import { cancelQuote } from '../slotly/core';
import { cancelRuleFor, lotAddress } from '../slotly/spaces';
import { BookingError, checkIn, reportOccupied } from '../slotly/backend';
import { plural } from '../format';
import { useT } from '../i18n';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { ConflictSheet } from './Conflict';

const MONTHS = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];

type StatusKey = 'status.upcoming' | 'status.parking' | 'status.conflict' | 'status.cancelled' | 'status.completed' | 'status.moved';
export function statusOf(b: Booking, now: number): { key: StatusKey; tone: 'ok' | 'info' | 'alert' | 'muted' } {
  if (b.status === 'active') {
    if (b.conflict?.status === 'open') return { key: 'status.conflict', tone: 'alert' };
    return now < b.arriveAt ? { key: 'status.upcoming', tone: 'ok' } : { key: 'status.parking', tone: 'info' };
  }
  if (b.movedTo) return { key: 'status.moved', tone: 'muted' };
  return b.status === 'cancelled' ? { key: 'status.cancelled', tone: 'muted' } : { key: 'status.completed', tone: 'muted' };
}

export function Trips() {
  const t = useT();
  const bookings = useStore((s) => s.bookings);
  const now = useStore((s) => s.sim.now);
  const finish = useStore((s) => s.finishBooking);
  const pushNotice = useStore((s) => s.pushNotice);
  const [conflict, setConflict] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const active = bookings.filter((b) => b.status === 'active').sort((a, b) => a.arriveAt - b.arriveAt);
  const past = bookings.filter((b) => b.status !== 'active').sort((a, b) => (b.closedAt ?? b.endAt) - (a.closedAt ?? a.endAt));
  const p = parts(now);
  const month = bookings.filter((b) => b.status !== 'cancelled' && parts(b.arriveAt).mo === p.mo && parts(b.arriveAt).y === p.y);
  const spent = month.reduce((s, b) => s + b.price, 0);

  const occupied = async (b: Booking) => {
    try { await reportOccupied(b.id, 'user'); setConflict(b.id); }
    catch (e) { pushNotice({ kind: 'alert', title: 'Не удалось отправить', text: e instanceof BookingError ? e.message : 'Проверьте интернет.' }); }
  };

  return (
    <div className="trips">
      <h2 className="page-title">{t('trips.title')}</h2>
      <div className="spend">
        <div><small>Потрачено в {MONTHS[p.mo]}</small><b className="num">{spent ? tenge(spent) : '0 ₸'}</b></div>
        <div><small>Поездок</small><b className="num">{month.length}</b></div>
        <div><small>Средний чек</small><b className="num">{month.length ? `${Math.round(spent / month.length)} ₸` : '—'}</b></div>
      </div>

      <h3>{t('trips.active')}</h3>
      {active.length === 0 && (
        <div className="emptycard">
          <EmptyArt />
          <p className="muted">{t('trips.empty')}</p>
        </div>
      )}
      {active.map((b) => {
        const lot = LOT_BY_ID[b.lotId];
        const before = now < b.arriveAt;
        const st = statusOf(b, now);
        const open = b.conflict?.status === 'open';
        return (
          <article key={b.id} className={`trip trip--active ${open ? 'trip--conflict' : ''}`}>
            <div className="trip__head">
              <div className="trip__space" aria-label={`Место ${b.spaceLabel ?? 'любое'}`}>
                <small>{t('book.space')}</small><b>{b.spaceLabel ?? '—'}</b>
              </div>
              <div className="trip__title">
                <span className={`pill pill--${st.tone}`}>{t(st.key)}</span>
                <b>{lot.name}</b>
                <small className="muted">{b.destName}</small>
              </div>
            </div>
            <dl className="trip__facts">
              <div><dt>{t('trips.address')}</dt><dd>{lotAddress(lot)}</dd></div>
              <div><dt>{t('trips.arrival')}</dt><dd>{fmtDate(b.arriveAt)}, {fmtDow(b.arriveAt)} · <b className="num">{fmtTime(b.arriveAt)}</b></dd></div>
              <div><dt>{t('trips.duration')}</dt><dd>{fmtDur(b.durationMin)}, до {fmtTime(b.endAt)}</dd></div>
              <div><dt>{t('trips.cost')}</dt><dd className="num">{b.price ? tenge(b.price) : 'Бесплатно'}{b.paid ? <em className="paid"> · Kaspi (демо), чек {b.paid.receipt}</em> : b.price ? ' · оплата на месте' : ''}</dd></div>
              <div><dt>{t('book.number')}</dt><dd className="num">{b.ref ?? `${b.code} (SLOTLY)`}{b.ref && <span className="muted"> · код {b.code}</span>}</dd></div>
            </dl>
            {b.via !== 'server' && b.spaceId && <p className="note note--tight">Демо-бронь: проверена на устройстве, сервер не подключён.</p>}
            {open && (
              <button className="banner banner--off banner--btn" onClick={() => setConflict(b.id)}>
                <Icon name="info" size={18} /><span><b>{t('conflict.title')}.</b> {t('trips.resolve')} →</span>
              </button>
            )}
            <div className="trip__actions">
              {before && <button className="btn btn--ghost btn--sm" onClick={() => setCancelId(b.id)}>{t('trips.cancel')}</button>}
              {b.spaceId && !open && !b.checkedInAt && (
                <button className="btn btn--ghost btn--sm btn--danger" onClick={() => occupied(b)}><Icon name="car" size={16} /> {t('trips.occupied')}</button>
              )}
              {b.spaceId && !before && !b.checkedInAt && !open && (
                <button className="btn btn--primary btn--sm" onClick={() => checkIn(b.id)}><Icon name="check" size={16} /> {t('trips.arrived')}</button>
              )}
              {!before && (
                <button className="btn btn--ghost btn--sm" onClick={() => { finish(b.id); pushNotice({ kind: 'info', title: 'Парковка завершена', text: lot.short }); }}>
                  {t('trips.finish')}
                </button>
              )}
            </div>
          </article>
        );
      })}

      <h3>{t('trips.history')}</h3>
      {past.length === 0 && <p className="muted">Здесь появятся завершённые поездки.</p>}
      <ul className="history">
        {past.map((b: Booking) => {
          const st = statusOf(b, now);
          return (
            <li key={b.id} className={b.status === 'cancelled' ? 'is-cancel' : ''}>
              <Icon name={b.status === 'cancelled' ? 'x' : 'check'} size={16} />
              <span>
                <b>{LOT_BY_ID[b.lotId].short}{b.spaceLabel ? ` · ${b.spaceLabel}` : ''}</b>
                <small>{fmtDate(b.arriveAt)}, {fmtTime(b.arriveAt)}–{fmtTime(b.endAt)}, {b.destName}{b.seeded ? ' (демо)' : ''}{b.ref ? ` · ${b.ref}` : ''}</small>
                {b.refund && <small className="ok">Возврат {tenge(b.refund.amount)}{b.refund.fee ? `, удержано ${tenge(b.refund.fee)}` : ''} (демо)</small>}
              </span>
              <em>{b.status === 'cancelled' ? t(st.key) : b.price ? tenge(b.price) : '0 ₸'}</em>
            </li>
          );
        })}
      </ul>
      <p className="note">Оплата в демо не списывается. {past.length} {plural(past.length, ['запись', 'записи', 'записей'])} в истории.</p>

      {conflict && <ConflictSheet bookingId={conflict} onClose={() => setConflict(null)} />}
      {cancelId && <CancelSheet id={cancelId} onClose={() => setCancelId(null)} />}
    </div>
  );
}

/** Отмена с учётом правил парковки: показываем, сколько вернётся, до подтверждения. */
function CancelSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const b = useStore((s) => s.bookings.find((x) => x.id === id));
  const now = useStore((s) => s.sim.now);
  const cancel = useStore((s) => s.cancelBooking);
  const notify = useStore((s) => s.notify);
  if (!b) return null;
  const lot = LOT_BY_ID[b.lotId];
  const rule = cancelRuleFor(lot);
  const q = cancelQuote({ start: b.arriveAt, paid: b.paid?.amount ?? 0, createdAt: b.createdAt }, now, rule);
  const go = () => {
    const r = cancel(b.id);
    if (r) notify({ kind: 'cancelled', title: 'Бронь отменена', bookingId: b.id, lotId: b.lotId,
      text: `${lot.short}${b.spaceLabel ? `, место ${b.spaceLabel}` : ''}. ${r.reason}${b.paid ? ` Возврат ${tenge(r.refund)} (демо).` : ''}` });
    onClose();
  };
  return (
    <Modal onClose={onClose} label="Отмена брони">
      <h2 className="modal__title">Отменить бронь?</h2>
      <p className="muted">{lot.name}{b.spaceLabel ? `, место ${b.spaceLabel}` : ''}, {fmtTime(b.arriveAt)}.</p>
      <dl className="summary">
        <div><dt>Правило</dt><dd>Бесплатно {rule.graceMin ? `${rule.graceMin} мин после брони и ` : ''}до {fmtTime(q.freeUntil)}{rule.lateFeeShare ? `, позже — удержание ${Math.round(rule.lateFeeShare * 100)}%` : ''}</dd></div>
        <div><dt>Сейчас</dt><dd>{q.reason}</dd></div>
        {b.paid && <div><dt>Удержание</dt><dd className="num">{tenge(q.fee) === 'бесплатно' ? '0 ₸' : tenge(q.fee)}</dd></div>}
        {b.paid && <div className="summary__total"><dt>Вернётся</dt><dd className="num">{q.refund ? tenge(q.refund) : '0 ₸'}</dd></div>}
      </dl>
      {b.paid && <p className="muted small">Демо: деньги не списывались, возврат только отмечается.</p>}
      <div className="row">
        <button className="btn btn--ghost btn--grow" onClick={onClose}>Оставить</button>
        <button className="btn btn--primary btn--grow" onClick={go} disabled={!q.allowed}>Отменить бронь</button>
      </div>
    </Modal>
  );
}

function EmptyArt() {
  return (
    <svg viewBox="0 0 160 90" width="160" height="90" aria-hidden="true">
      <rect x="8" y="58" width="144" height="10" rx="5" fill="var(--cream)" />
      <path d="M40 20v38M120 20v38" stroke="var(--cobalt)" strokeWidth="4" strokeLinecap="round" strokeDasharray="8 7" />
      <circle cx="80" cy="36" r="16" fill="var(--cobalt)" />
      <path d="M74 36h12M80 30v12" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}
