// Фирменные элементы SLOTLY: знак, словесный знак и небольшие иллюстрации в стиле Playful Minimalism.

/** Знак: кобальтовый скруглённый квадрат с округлой «S», точка — «ваш слот». */
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="logo-mark">
      <rect width="48" height="48" rx="15" fill="var(--cobalt)" />
      <path d="M31.5 16.2c-1.7-2.5-4.4-3.7-7.6-3.7-4.4 0-7.4 2.5-7.4 5.8 0 7.8 15.3 4.7 15.3 12.9 0 3.6-3.3 6-7.9 6-3.5 0-6.5-1.5-8-4"
        fill="none" stroke="#F8F2EF" strokeWidth="5" strokeLinecap="round" />
      <circle cx="37.8" cy="37.8" r="3.3" fill="#F0E3DD" />
    </svg>
  );
}

export function Wordmark({ sub }: { sub?: string }) {
  return (
    <span className="wordmark-wrap">
      <b className="wordmark">SLOTLY</b>
      {sub && <small>{sub}</small>}
    </span>
  );
}

/** Иллюстрация главного экрана: ряд мест, одно — ваше, к нему подъезжает машинка. */
export function HeroArt() {
  return (
    <svg className="hero__art" viewBox="0 0 220 120" width="220" height="120" aria-hidden="true">
      <ellipse cx="110" cy="108" rx="100" ry="8" fill="var(--cream-deep)" />
      {[18, 62, 106, 150].map((x, i) => (
        <g key={x}>
          <rect x={x} y="18" width="44" height="78" rx="12" fill={i === 2 ? 'var(--cobalt-soft)' : 'var(--cream)'} />
          <path d={`M${x + 4} 26v62`} stroke={i === 2 ? 'var(--cobalt)' : 'var(--brown-soft)'} strokeWidth="3" strokeLinecap="round" strokeDasharray="7 7" />
        </g>
      ))}
      <path d="M198 26v62" stroke="var(--brown-soft)" strokeWidth="3" strokeLinecap="round" strokeDasharray="7 7" />
      <g className="hero__pin">
        <path d="M128 6c-7 0-12 5-12 11.5 0 8 12 19 12 19s12-11 12-19C140 11 135 6 128 6Z" fill="var(--cobalt)" />
        <circle cx="128" cy="17.5" r="4.5" fill="#fff" />
      </g>
      <g className="hero__car" transform="translate(112 50)">
        <rect x="0" y="0" width="32" height="44" rx="11" fill="var(--brown)" />
        <rect x="5" y="8" width="22" height="11" rx="4" fill="var(--cream)" />
        <rect x="5" y="27" width="22" height="9" rx="4" fill="var(--cream)" opacity="0.7" />
        <circle cx="11" cy="13" r="1.6" fill="var(--charcoal)" /><circle cx="21" cy="13" r="1.6" fill="var(--charcoal)" />
        <path d="M13 16.2q3 2 6 0" stroke="var(--charcoal)" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      </g>
      <g transform="translate(30 52)" opacity="0.9">
        <rect x="0" y="0" width="26" height="36" rx="9" fill="var(--charcoal)" opacity="0.18" />
      </g>
    </svg>
  );
}
