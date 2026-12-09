// Профиль SLOTLY: язык, центр уведомлений, честные источники данных и что готовится для Алматы.
import { useStore, type InboxKind } from '../store';
import { fmtTime, fmtDate } from '../engine/time';
import { LANGS, useT } from '../i18n';
import { backendLabel, backendMode } from '../slotly/backend';
import { ROADMAP } from '../slotly/roadmap';
import { Icon } from './Icon';
import { Logo } from './Brand';
import { HelpSection } from './Guide';

const KIND_ICON: Record<InboxKind, string> = {
  confirmed: 'check', ending: 'clock', conflict: 'info', taken: 'car', cancelled: 'x', alternative: 'pin',
  refund: 'wallet', operator: 'info', spot: 'bell', info: 'info',
};

export function Profile() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const setLang = useStore((s) => s.setLang);
  const inbox = useStore((s) => s.inbox);
  const markRead = useStore((s) => s.markInboxRead);
  const unread = inbox.filter((i) => !i.read).length;

  return (
    <div className="profile">
      <div className="profile__card">
        <Logo size={44} />
        <div>
          <b className="wordmark">SLOTLY</b>
          <small>{t('app.tagline')}</small>
        </div>
      </div>

      <h3>{t('profile.lang')}</h3>
      <div className="seg" role="radiogroup" aria-label={t('profile.lang')}>
        {LANGS.map((l) => (
          <button key={l.id} role="radio" aria-checked={lang === l.id} className={lang === l.id ? 'on' : ''} onClick={() => setLang(l.id)}>{l.label}</button>
        ))}
      </div>
      {lang === 'kk' && <p className="muted small">Қазақ тілінде: навигация, бронь, «Броньдарым», қайшылық және профиль. Қалған экрандар әзірге орыс тілінде.</p>}

      <HelpSection />

      <div className="profile__row">
        <h3>{t('profile.notifs')} {unread > 0 && <em className="badge badge--inline">{unread}</em>}</h3>
        {unread > 0 && <button className="link" onClick={markRead}>{t('profile.readAll')}</button>}
      </div>
      {inbox.length === 0 ? <p className="muted">{t('profile.noNotifs')}</p> : (
        <ul className="inbox">
          {inbox.slice(0, 30).map((i) => (
            <li key={i.id} className={`inbox__item inbox__item--${i.kind} ${i.read ? '' : 'is-new'}`}>
              <span className="inbox__ic"><Icon name={KIND_ICON[i.kind]} size={18} /></span>
              <span className="inbox__body">
                <b>{i.title}</b>
                {i.text && <small>{i.text}</small>}
                <time className="num">{fmtDate(i.at)}, {fmtTime(i.at)}</time>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3>{t('profile.data')}</h3>
      <ul className="sources">
        <li><span className={`src ${backendMode === 'server' ? 'src--osm' : 'src--demo'}`}>{backendMode === 'server' ? 'сервер' : 'демо'}</span> Бронирование: {backendLabel}.</li>
        <li><span className="src src--demo">демо</span> Состояние мест: симуляция «въезд/выезд». Датчики мест, камеры и операторы парковок пока не подключены — приложение подписывает источник у каждого места.</li>
        <li><span className="src src--demo">демо</span> Оплата и возвраты: Kaspi — демонстрация, деньги не списываются.</li>
        <li><span className="src src--osm">OSM</span> Каталог парковок Казахстана — OpenStreetMap.</li>
      </ul>

      <h3>{t('profile.next')}</h3>
      <div className="roadmap">
        {ROADMAP.map((r) => (
          <div key={r.id} className="roadmap__item">
            <span className="roadmap__ic" aria-hidden="true">{r.emoji}</span>
            <span><b>{r.title}</b><small>{r.text}</small></span>
            <em className={`pill pill--${r.status === 'ready' ? 'ok' : 'muted'}`}>{r.status === 'ready' ? 'есть' : 'скоро'}</em>
          </div>
        ))}
      </div>
    </div>
  );
}
