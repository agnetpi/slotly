// SLOTLY Smart Booking: схема мест → место → дата и время → продолжительность → стоимость → оплата → подтверждение.
// Бронь проверяется сервером SLOTLY (если подключён) или той же проверкой пересечений на устройстве (демо).
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import type { Lot } from '../data/places';
import { isOpenAt } from '../engine/model';
import { priceFor, tenge } from '../engine/pricing';
import { MIN, fmtDate, fmtDow, fmtTime, fmtDur } from '../engine/time';
import { almatyDayStart, cancelQuote, type Space } from '../slotly/core';
import { SOURCE_LABEL, bestFree, cancelRuleFor, lotAddress, zonesOf, type SpaceView } from '../slotly/spaces';
import { useSpaceStates } from '../slotly/useSpaces';
import { BookingError, backendLabel, backendMode, backendNow, bookSpace } from '../slotly/backend';
import type { Booking } from '../engine/model';
import { useT } from '../i18n';
import { Modal } from './Modal';
import { Icon } from './Icon';
import { KaspiSheet, usePayAttempt } from './Kaspi';
import { Hint, TipCard } from './Guide';
import { STEP_TIPS } from '../slotly/tips';

/** Для системной «Назад»: завершена ли бронь и идёт ли «Оплачиваю…». */
export const bookFlowState = { done: false, paying: false };

const STEP = 15;
const DURS = [30, 60, 120, 180, 240, 480];
const roundUp = (ms: number) => Math.ceil(ms / (STEP * MIN)) * STEP * MIN;

type Step = 'space' | 'time' | 'confirm';

export function BookFlow({ lot, destName, defaultArrive, defaultDuration, onClose }: {
  lot: Lot; destName: string; defaultArrive: number; defaultDuration: number; onClose: () => void;
}) {
  const t = useT();
  const setTab = useStore((s) => s.setTab);
  const notify = useStore((s) => s.notify);
  const pushNotice = useStore((s) => s.pushNotice);
  const now = backendNow();
  const [step, setStep] = useState<Step>('space');
  const maxDur = lot.maxMin ?? 24 * 60;
  const [start, setStart] = useState(() => Math.max(roundUp(defaultArrive), roundUp(now)));
  const [dur, setDur] = useState(() => Math.min(defaultDuration, maxDur));
  const at = useMemo(() => ({ start, end: start + dur * MIN }), [start, dur]);
  const { states, loading, error } = useSpaceStates(lot, at);
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const sel = spaceId ? states.get(spaceId) ?? null : null;
  const price = priceFor(lot, start, dur);
  const [pay, setPay] = useState<'kaspi' | 'onsite'>(price.total > 0 ? 'kaspi' : 'onsite');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Booking | null>(null);
  const [kaspi, setKaspi] = useState(false);
  const p = usePayAttempt();
  bookFlowState.paying = p.paying;
  useEffect(() => { bookFlowState.done = false; }, []);
  useEffect(() => { if (price.total === 0) setPay('onsite'); }, [price.total]);

  const confirm = async () => {
    if (!sel) return;
    setBusy(true); setErr(null);
    try {
      const b = await bookSpace({ lot, space: sel.space, start, durationMin: dur, destName, pay });
      bookFlowState.done = true;
      setDone(b);
      notify({ kind: 'confirmed', title: 'Бронь подтверждена', text: `${lot.short}, место ${b.spaceLabel}, ${fmtTime(b.arriveAt)}. Номер ${b.ref}.`, bookingId: b.id, lotId: lot.id });
    } catch (e) {
      const msg = e instanceof BookingError && e.code === 'SLOT_TAKEN' ? t('book.taken') : (e as Error).message;
      setErr(msg);
      setKaspi(false);
      if (e instanceof BookingError && e.code === 'SLOT_TAKEN') { setSpaceId(null); setStep('space'); }
    } finally { setBusy(false); }
  };
  const start2pay = () => { if (pay === 'kaspi' && price.total > 0) setKaspi(true); else void confirm(); };
  const cancelPay = () => { if (p.cancel()) pushNotice({ kind: 'info', title: 'Оплата отменена', text: 'Деньги не списаны, бронь не создана.' }); };

  if (kaspi && !done) {
    return (
      <KaspiSheet amount={price.total} sub={`SLOTLY · ${lot.name}, место ${sel?.space.label}, ${fmtDur(dur)}`} paying={p.paying || busy}
        steps={['В рабочей версии здесь откроется Kaspi.kz с готовым счётом.', 'Если за это время место успели занять, бронь не создаётся и оплата не проводится.']}
        onPay={() => p.pay(() => void confirm())} onBack={() => setKaspi(false)} onCancel={cancelPay} />
    );
  }

  if (done) return <Done b={done} lot={lot} onClose={onClose} onMine={() => { setTab('trips'); onClose(); }} />;

  const steps: [Step, string][] = [['space', t('book.step.space')], ['time', t('book.step.time')], ['confirm', t('book.step.confirm')]];
  const okForTime = sel?.state === 'free';
  const rule = cancelRuleFor(lot);
  const q = cancelQuote({ start, paid: pay === 'kaspi' ? price.total : 0 }, now, rule);

  return (
    <Modal onClose={onClose} label={t('book.title')} wide>
      <div className="bf">
        <header className="bf__head">
          <div>
            <h2 className="modal__title">{t('book.title')}</h2>
            <p className="muted small">{lot.name}</p>
          </div>
          <button className="icon-btn icon-btn--dark" onClick={onClose} aria-label="Закрыть"><Icon name="x" size={18} /></button>
        </header>
        <ol className="stepper" aria-label="Шаги">
          {steps.map(([id, label], i) => (
            <li key={id} className={id === step ? 'on' : steps.findIndex((x) => x[0] === step) > i ? 'done' : ''}>
              <span>{i + 1}</span>{label}
            </li>
          ))}
        </ol>
        <button className="bf__when" onClick={() => setStep('time')}>
          <Icon name="clock" size={16} /> {dayLabel(start, now, t)}, {fmtTime(start)}–{fmtTime(at.end)} · {fmtDur(dur)}
          <span className="link">изменить</span>
        </button>
        {err && <div className="banner banner--off" role="alert"><Icon name="info" size={18} /><span>{err}</span></div>}

        {step === 'space' && (
          <>
            {error && <div className="banner banner--off"><Icon name="info" size={18} /><span>{error}</span></div>}
            <Hint id="space-map">Белые места — свободны. Нажмите на любое или «Выбрать за меня», затем «Дальше».</Hint>
            <TipCard tip={STEP_TIPS.space} />
            {loading ? <div className="skeleton"><span /><span /></div> : (
              <SpaceMap lot={lot} states={states} selected={spaceId} onSelect={setSpaceId} />
            )}
            <SpaceInfo v={sel} />
            <div className="bf__bar">
              <button className="btn btn--ghost" onClick={() => { const b = bestFree(states); if (b) setSpaceId(b.id); }}>
                <Icon name="star" size={16} /> {t('book.pickForMe')}
              </button>
              <button className="btn btn--primary btn--grow" disabled={!okForTime} onClick={() => setStep('time')}>{t('book.next')}</button>
            </div>
          </>
        )}

        {step === 'time' && (
          <>
            <TimePicker lot={lot} now={now} start={start} dur={dur} maxDur={maxDur} onStart={setStart} onDur={setDur} />
            <div className="pricebox">
              <div><small>{t('book.cost')} · {fmtDur(dur)}</small><b className="num">{price.total ? tenge(price.total) : 'Бесплатно'}</b></div>
              <ul>{price.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            </div>
            {sel && sel.state !== 'free' && (
              <div className="banner banner--warn"><Icon name="info" size={18} />
                <span>{t('book.unavailable')} <button className="link" onClick={() => setStep('space')}>{t('book.chooseOther')}</button></span>
              </div>
            )}
            <div className="bf__bar">
              <button className="btn btn--ghost" onClick={() => setStep('space')}>{t('book.back')}</button>
              <button className="btn btn--primary btn--grow" disabled={!sel || sel.state !== 'free' || !isOpenAt(lot, start)} onClick={() => setStep('confirm')}>{t('book.next')}</button>
            </div>
          </>
        )}

        {step === 'confirm' && sel && (
          <>
            <dl className="summary">
              <div><dt>Парковка</dt><dd>{lot.name}<small className="block-sm">{lotAddress(lot)}</small></dd></div>
              <div><dt>{t('book.space')}</dt><dd><b className="spacechip">{sel.space.label}</b>{kindNote(sel.space)}</dd></div>
              <div><dt>{t('trips.arrival')}</dt><dd>{fmtDate(start)}, {fmtDow(start)} · {fmtTime(start)}</dd></div>
              <div><dt>{t('book.duration')}</dt><dd>{fmtDur(dur)}, до {fmtTime(at.end)}</dd></div>
              <div className="summary__total"><dt>Итого</dt><dd className="num">{price.total ? tenge(price.total) : 'Бесплатно'}</dd></div>
            </dl>
            {price.total > 0 && (
              <div className="paychoice" role="radiogroup" aria-label="Способ оплаты">
                <button role="radio" aria-checked={pay === 'kaspi'} className={pay === 'kaspi' ? 'on' : ''} onClick={() => setPay('kaspi')}>
                  <span className="paychoice__k">K</span><span><b>{t('book.payKaspi')}</b><small>{t('book.payKaspiHint')}</small></span>
                </button>
                <button role="radio" aria-checked={pay === 'onsite'} className={pay === 'onsite' ? 'on' : ''} onClick={() => setPay('onsite')}>
                  <span className="paychoice__k paychoice__k--cash">₸</span><span><b>{t('book.payOnsite')}</b><small>{t('book.payOnsiteHint')}</small></span>
                </button>
              </div>
            )}
            <p className="rules small"><Icon name="info" size={14} /> Отмена: бесплатно {rule.graceMin ? `${rule.graceMin} мин после брони и ` : ''}до {fmtTime(Math.max(q.freeUntil, now))}
              {rule.lateFeeShare > 0 && price.total > 0 ? `, позже — удерживается ${Math.round(rule.lateFeeShare * 100)}%` : ''}; после {fmtTime(start)} бронь можно только завершить.</p>
            <p className="srcline small"><span className={`src ${backendMode === 'server' ? 'src--osm' : 'src--demo'}`}>{backendMode === 'server' ? 'сервер' : 'демо'}</span> {backendLabel}. Оплата — демо, деньги не списываются.</p>
            <div className="bf__bar">
              <button className="btn btn--ghost" onClick={() => setStep('time')} disabled={busy}>{t('book.back')}</button>
              <button className={`btn btn--grow ${pay === 'kaspi' && price.total > 0 ? 'btn--kaspi' : 'btn--primary'}`} onClick={start2pay} disabled={busy}>
                {busy ? <><span className="spin" /> {t('book.checking')}</> : pay === 'kaspi' && price.total > 0 ? `Оплатить через Kaspi · ${tenge(price.total)}` : t('book.confirm')}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function dayLabel(ms: number, now: number, t: ReturnType<typeof useT>) {
  const d = Math.round((almatyDayStart(ms) - almatyDayStart(now)) / (24 * 60 * MIN));
  return d === 0 ? t('book.today') : d === 1 ? t('book.tomorrow') : `${fmtDow(ms)}, ${fmtDate(ms)}`;
}
const kindNote = (s: Space) => (s.kind === 'ev' ? <small className="block-sm">⚡ место с зарядкой для электромобиля</small>
  : s.kind === 'accessible' ? <small className="block-sm">♿ место для людей с инвалидностью</small> : null);

/** Схема мест: зоны по 24 места, два двойных ряда вдоль проезда. */
export function SpaceMap({ lot, states, selected, onSelect, readOnly }: {
  lot: Lot; states: Map<string, SpaceView>; selected: string | null; onSelect?: (id: string) => void; readOnly?: boolean;
}) {
  const t = useT();
  const zones = zonesOf(lot);
  const [zone, setZone] = useState(() => (selected ? selected.split(':')[1].split('-')[0] : zones[0].id));
  useEffect(() => { if (selected) setZone(selected.split(':')[1].split('-')[0]); }, [selected]);
  const z = zones.find((x) => x.id === zone) ?? zones[0];
  const freeIn = (id: string) => zones.find((x) => x.id === id)!.spaces.filter((s) => states.get(s.id)?.state === 'free').length;
  const rows = [z.spaces.slice(0, 6), z.spaces.slice(6, 12), z.spaces.slice(12, 18), z.spaces.slice(18, 24)];
  const total = [...states.values()];
  const count = (st: string) => total.filter((v) => v.state === st).length;

  return (
    <div className="smap">
      <ul className="legend" aria-label="Обозначения">
        <li><i className="sp sp--free" /> {t('state.free')} <b className="num">{count('free')}</b></li>
        <li><i className="sp sp--booked" /> {t('state.booked')}</li>
        <li><i className="sp sp--occupied" /> {t('state.occupied')}</li>
        <li><i className="sp sp--conflict" /> {t('state.conflict')}</li>
        <li><i className="sp sp--mine" /> {t('state.mine')}</li>
      </ul>
      {zones.length > 1 && (
        <div className="zones" role="tablist" aria-label={t('book.zone')}>
          {zones.map((x) => (
            <button key={x.id} role="tab" aria-selected={x.id === z.id} className={x.id === z.id ? 'on' : ''} onClick={() => setZone(x.id)}>
              {x.id}<small>{freeIn(x.id)}</small>
            </button>
          ))}
        </div>
      )}
      <div className="lotplan" aria-label={z.title}>
        <p className="lotplan__title">{z.title}</p>
        {rows.map((r, i) => r.length ? (
          <div key={i} className={`lotplan__row ${i % 2 ? 'lotplan__row--b' : ''}`}>
            {r.map((s) => {
              const v = states.get(s.id);
              const st = v ? (v.mine ? 'mine' : v.state) : 'free';
              const label = `${s.label}: ${v?.mine ? t('state.mine') : t(`state.${v?.state ?? 'free'}` as 'state.free')}${s.kind === 'ev' ? ', зарядка' : s.kind === 'accessible' ? ', для людей с инвалидностью' : ''}`;
              return (
                <button key={s.id} className={`sp sp--${st} ${selected === s.id ? 'is-sel' : ''}`} aria-pressed={selected === s.id} aria-label={label}
                  disabled={readOnly} onClick={() => onSelect?.(s.id)}>
                  <span className="sp__n">{s.n}</span>
                  {s.kind === 'ev' && <span className="sp__ic" aria-hidden="true">⚡</span>}
                  {s.kind === 'accessible' && <span className="sp__ic" aria-hidden="true">♿</span>}
                </button>
              );
            })}
            {i === 0 && <div className="lotplan__lane" aria-hidden="true"><span>{t('book.entrance')} →</span><em>{t('book.lane')}</em></div>}
            {i === 2 && <div className="lotplan__lane" aria-hidden="true"><em>{t('book.lane')}</em></div>}
          </div>
        ) : null)}
      </div>
    </div>
  );
}

function SpaceInfo({ v }: { v: SpaceView | null }) {
  const t = useT();
  if (!v) return <p className="muted small">Нажмите на свободное место на схеме или «{t('book.pickForMe')}».</p>;
  return (
    <div className={`spinfo spinfo--${v.mine ? 'mine' : v.state}`}>
      <b className="spacechip">{v.space.label}</b>
      <div>
        <b>{v.mine ? t('state.mine') : t(`state.${v.state}` as 'state.free')}{v.foreign ? ' · бронь другого водителя (демо)' : ''}</b>
        <small>Источник: {SOURCE_LABEL[v.source]}{v.updatedAt ? ` · обновлено ${fmtTime(v.updatedAt)}` : ''}</small>
        {kindNote(v.space)}
      </div>
    </div>
  );
}

function TimePicker({ lot, now, start, dur, maxDur, onStart, onDur }: {
  lot: Lot; now: number; start: number; dur: number; maxDur: number; onStart: (ms: number) => void; onDur: (m: number) => void;
}) {
  const t = useT();
  const day0 = almatyDayStart(now);
  const days = [0, 1, 2, 3].map((d) => day0 + d * 24 * 60 * MIN);
  const curDay = almatyDayStart(start);
  const slots = useMemo(() => {
    const out: number[] = [];
    const from = Math.max(curDay, roundUp(now));
    for (let ms = from; ms < curDay + 24 * 60 * MIN; ms += STEP * MIN) if (isOpenAt(lot, ms)) out.push(ms);
    return out;
  }, [curDay, now, lot]);
  const pickDay = (d: number) => {
    const sameTime = d + (start - curDay);
    const first = Math.max(d, roundUp(now));
    onStart(isOpenAt(lot, sameTime) && sameTime >= first ? sameTime : slotFrom(lot, first, d));
  };
  return (
    <div className="tpick">
      <h3>{t('book.date')}</h3>
      <div className="chips" role="radiogroup" aria-label={t('book.date')}>
        {days.map((d, i) => (
          <button key={d} role="radio" aria-checked={d === curDay} className={`chip ${d === curDay ? 'chip--on' : ''}`} onClick={() => pickDay(d)}>
            {i === 0 ? t('book.today') : i === 1 ? t('book.tomorrow') : `${fmtDow(d)}, ${fmtDate(d).split(' ')[0]}`}
          </button>
        ))}
      </div>
      <h3>{t('book.arrival')}</h3>
      {slots.length ? (
        <div className="slots" role="radiogroup" aria-label={t('book.arrival')}>
          {slots.map((ms) => (
            <button key={ms} role="radio" aria-checked={ms === start} className={`slot num ${ms === start ? 'on' : ''}`} onClick={() => onStart(ms)}>{fmtTime(ms)}</button>
          ))}
        </div>
      ) : <p className="muted small">В этот день парковка уже закрыта — выберите другой.</p>}
      <h3>{t('book.duration')}</h3>
      <div className="seg seg--wrap" role="radiogroup" aria-label={t('book.duration')}>
        {DURS.filter((m) => m <= maxDur).map((m) => (
          <button key={m} role="radio" aria-checked={dur === m} className={dur === m ? 'on' : ''} onClick={() => onDur(m)}>{m < 60 ? `${m} мин` : `${m / 60} ч`}</button>
        ))}
      </div>
      {lot.maxMin && <p className="muted small">На этой парковке можно стоять не дольше {fmtDur(lot.maxMin)}.</p>}
    </div>
  );
}

function slotFrom(lot: Lot, from: number, day: number) {
  for (let ms = from; ms < day + 24 * 60 * MIN; ms += STEP * MIN) if (isOpenAt(lot, ms)) return ms;
  return from;
}

function Done({ b, lot, onClose, onMine }: { b: Booking; lot: Lot; onClose: () => void; onMine: () => void }) {
  const t = useT();
  return (
    <Modal onClose={onClose} label={t('book.done')}>
      <div className="success">
        <div className="success__bay" aria-hidden="true"><b>{b.spaceLabel}</b></div>
        <h2>{t('book.done')}</h2>
        <p>{lot.name}. Ждём {fmtDate(b.arriveAt)} к {fmtTime(b.arriveAt)}, стоянка до {fmtTime(b.endAt)}.</p>
        <dl className="facts facts--tight">
          <div><dt>{t('book.number')}</dt><dd className="num">{b.ref}</dd></div>
          <div><dt>Код на въезде</dt><dd className="num">{b.code}</dd></div>
          <div><dt>{t('book.space')}</dt><dd>{b.spaceLabel}</dd></div>
          <div><dt>{t('trips.cost')}</dt><dd className="num">{b.price ? tenge(b.price) : 'Бесплатно'}</dd></div>
        </dl>
        {b.paid
          ? <p className="paidline"><Icon name="check" size={16} /> Оплачено через Kaspi (демо) · {tenge(b.paid.amount)} · чек {b.paid.receipt}</p>
          : b.price > 0 && <p className="muted small">Оплата на месте при въезде.</p>}
        <p className="muted small">{b.via === 'server' ? 'Бронь подтверждена сервером SLOTLY.' : 'Демо: бронь проверена на устройстве — сервер не подключён.'}</p>
        <div className="row">
          <button className="btn btn--ghost btn--grow" onClick={onMine}>{t('book.toMine')}</button>
          <button className="btn btn--primary btn--grow" onClick={onClose}>{t('book.ok')}</button>
        </div>
      </div>
    </Modal>
  );
}
