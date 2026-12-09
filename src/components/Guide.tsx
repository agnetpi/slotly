// Помощь новичку: знакомство при первом запуске, одноразовые подсказки, советы начинающему водителю, раздел «Помощь».
import { useState, type ReactNode } from 'react';
import { useStore } from '../store';
import { LANGS, useT } from '../i18n';
import { FAQ, type Tip as TipT } from '../slotly/tips';
import { HeroArt, Logo } from './Brand';
import { Icon } from './Icon';

/** Подсказка «нажмите сюда», которая показывается один раз. */
export function Hint({ id, children }: { id: string; children: ReactNode }) {
  const t = useT();
  const seen = useStore((s) => s.seenHints.includes(id));
  const onboarded = useStore((s) => s.onboarded);
  if (seen || !onboarded) return null;
  return (
    <div className="hint" role="note">
      <Icon name="info" size={18} />
      <span>{children}</span>
      <button className="link" onClick={() => useStore.getState().seeHint(id)}>{t('hint.ok')}</button>
    </div>
  );
}

/** Совет начинающему водителю: виден, только если включён режим новичка; можно свернуть. */
export function TipCard({ tip }: { tip: TipT }) {
  const t = useT();
  const novice = useStore((s) => s.novice);
  const closed = useStore((s) => s.seenHints.includes(`tip:${tip.id}`));
  const [open, setOpen] = useState(!closed);
  if (!novice) return null;
  return (
    <section className={`tip ${open ? 'tip--open' : ''}`}>
      <button className="tip__head" aria-expanded={open} onClick={() => { setOpen(!open); if (open) useStore.getState().seeHint(`tip:${tip.id}`); }}>
        <span className="tip__ic" aria-hidden="true"><Icon name="info" size={16} /></span>
        <span><small>{t('tip.title')}</small><b>{tip.title}</b></span>
        <Icon name={open ? 'up' : 'down'} size={18} />
      </button>
      {open && <ul>{tip.points.map((p) => <li key={p}>{p}</li>)}</ul>}
    </section>
  );
}

const SLIDES = ['1', '2', '3', '4'] as const;

/** Знакомство при первом запуске: 4 коротких экрана, язык и вопрос «Вы недавно за рулём?». */
export function Onboarding() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const [i, setI] = useState(0);
  const finish = (novice?: boolean) => {
    const st = useStore.getState();
    if (novice != null) st.setNovice(novice);
    st.setOnboarded();
  };
  const last = i === SLIDES.length;
  return (
    <div className="ob" role="dialog" aria-modal="true" aria-label="Знакомство со SLOTLY">
      <div className="ob__top">
        <span className="ob__brand"><Logo size={30} /><b className="wordmark">SLOTLY</b></span>
        <div className="seg" role="radiogroup" aria-label="Язык">
          {LANGS.map((l) => <button key={l.id} role="radio" aria-checked={lang === l.id} className={lang === l.id ? 'on' : ''} onClick={() => useStore.getState().setLang(l.id)}>{l.short}</button>)}
        </div>
      </div>
      <div className="ob__art" aria-hidden="true">{last ? <NoviceArt /> : <SlideArt n={i} />}</div>
      {!last ? (
        <div className="ob__body">
          <h1>{t(`ob.${SLIDES[i]}.t` as 'ob.1.t')}</h1>
          <p>{t(`ob.${SLIDES[i]}.p` as 'ob.1.p')}</p>
        </div>
      ) : (
        <div className="ob__body">
          <h1>{t('ob.novice.q')}</h1>
          <p>{t('ob.novice.hint')}</p>
        </div>
      )}
      <div className="ob__dots" aria-hidden="true">{[...SLIDES, 'n'].map((s, k) => <i key={s} className={k === i ? 'on' : ''} />)}</div>
      <div className="ob__bar">
        {!last ? (
          <>
            <button className="btn btn--ghost" onClick={() => finish()}>{t('ob.skip')}</button>
            <button className="btn btn--primary btn--grow" onClick={() => setI(i + 1)}>{t('ob.next')}</button>
          </>
        ) : (
          <div className="ob__choice">
            <button className="btn btn--primary btn--full" onClick={() => finish(true)}>{t('ob.novice.yes')}</button>
            <button className="btn btn--ghost btn--full" onClick={() => finish(false)}>{t('ob.novice.no')}</button>
          </div>
        )}
      </div>
    </div>
  );
}

function SlideArt({ n }: { n: number }) {
  if (n === 0) return <HeroArt />;
  if (n === 1) {
    return (
      <svg viewBox="0 0 220 120" width="220" height="120">
        {[['var(--ok)', 'Много', 20], ['var(--tight)', 'Мало', 85], ['var(--full)', 'Нет', 150]].map(([c, l, x]) => (
          <g key={String(l)} transform={`translate(${x} 22)`}>
            <rect width="54" height="54" rx="16" fill={String(c)} />
            <text x="27" y="36" textAnchor="middle" fill="#fff" fontFamily="var(--f-display)" fontWeight="600" fontSize="20">P</text>
            <text x="27" y="82" textAnchor="middle" fill="var(--text-2)" fontFamily="var(--f-body)" fontSize="13">{String(l)}</text>
          </g>
        ))}
      </svg>
    );
  }
  if (n === 2) {
    return (
      <svg viewBox="0 0 220 120" width="220" height="120">
        {Array.from({ length: 6 }, (_, k) => (
          <rect key={k} x={14 + k * 33} y="26" width="28" height="44" rx="8" fill={k === 3 ? 'var(--cobalt)' : k === 1 ? 'var(--brown-soft)' : 'var(--surface)'} stroke="var(--line-strong)" strokeWidth="1.5" />
        ))}
        <text x="113" y="54" textAnchor="middle" fill="#fff" fontFamily="var(--f-num)" fontWeight="600" fontSize="13">B-4</text>
        <rect x="60" y="84" width="100" height="26" rx="13" fill="var(--cobalt-soft)" />
        <text x="110" y="101" textAnchor="middle" fill="var(--cobalt)" fontFamily="var(--f-num)" fontWeight="600" fontSize="12">SL-7K2Q-48</text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 220 120" width="220" height="120">
      <path d="M24 96C60 96 60 40 110 40s60 40 86 40" fill="none" stroke="var(--cobalt)" strokeWidth="7" strokeLinecap="round" />
      <path d="M196 80v22" stroke="var(--brown)" strokeWidth="4" strokeLinecap="round" strokeDasharray="5 6" />
      <circle cx="24" cy="96" r="10" fill="var(--cobalt)" stroke="#fff" strokeWidth="3" />
      <rect x="184" y="62" width="26" height="26" rx="8" fill="var(--cobalt)" />
      <text x="197" y="80" textAnchor="middle" fill="#fff" fontFamily="var(--f-display)" fontWeight="600" fontSize="15">P</text>
      <circle cx="196" cy="108" r="6" fill="var(--brown)" />
    </svg>
  );
}

function NoviceArt() {
  return (
    <svg viewBox="0 0 220 120" width="220" height="120">
      <circle cx="110" cy="62" r="46" fill="var(--cobalt-soft)" />
      <circle cx="110" cy="62" r="30" fill="none" stroke="var(--cobalt)" strokeWidth="7" />
      <circle cx="110" cy="62" r="7" fill="var(--cobalt)" />
      <path d="M110 55V32M103 66 84 78M117 66l19 12" stroke="var(--cobalt)" strokeWidth="6" strokeLinecap="round" />
      <rect x="150" y="14" width="40" height="30" rx="8" fill="var(--ok)" />
      <text x="170" y="35" textAnchor="middle" fill="#fff" fontFamily="var(--f-display)" fontWeight="700" fontSize="18">!</text>
    </svg>
  );
}

/** Раздел «Помощь» в профиле: настройки для новичка и частые вопросы. */
export function HelpSection() {
  const t = useT();
  const novice = useStore((s) => s.novice);
  const bigText = useStore((s) => s.bigText);
  return (
    <>
      <h3>{t('help.title')}</h3>
      <div className="help">
        <label className="switch"><input type="checkbox" checked={novice} onChange={(e) => useStore.getState().setNovice(e.target.checked)} /><span>{t('help.novice')}</span></label>
        <label className="switch"><input type="checkbox" checked={bigText} onChange={(e) => useStore.getState().setBigText(e.target.checked)} /><span>{t('help.big')}</span></label>
        <button className="btn btn--ghost btn--sm" onClick={() => useStore.getState().resetHints()}>{t('help.tour')}</button>
      </div>
      <div className="faq">
        {FAQ.map((f) => (
          <details key={f.q}>
            <summary>{f.q}</summary>
            <p>{f.a}</p>
          </details>
        ))}
      </div>
    </>
  );
}
