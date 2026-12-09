-- SLOTLY — схема для PostgreSQL (боевой вариант; SQLite-сервер в server/index.ts — для пилота и демо).
-- Двойная бронь исключена ограничением EXCLUDE: база не даст записать две держащие место брони
-- с пересекающимся временем, даже при одновременных транзакциях.

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_hash  text UNIQUE,                -- телефон хранится только как хеш
  role        text NOT NULL DEFAULT 'driver' CHECK (role IN ('driver', 'operator', 'admin')),
  lang        text NOT NULL DEFAULT 'ru' CHECK (lang IN ('ru', 'kk')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE parking_lots (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  address     text,
  location    point NOT NULL,
  capacity    int NOT NULL CHECK (capacity > 0),
  kind        text NOT NULL,              -- underground | surface | street | multilevel
  type        text NOT NULL,              -- mall | office | station | ...
  bookable    boolean NOT NULL,
  tariff      jsonb NOT NULL,             -- { perHour, freeMin, paidFrom, paidTo, dailyMax }
  hours       int4range,                  -- часы работы, NULL — круглосуточно
  cancel_rule jsonb NOT NULL DEFAULT '{"freeUntilMin":15,"lateFeeShare":0.5}',
  tags        text[] NOT NULL DEFAULT '{}' -- ev, park_and_ride, metro, event_zone
);

CREATE TABLE parking_spaces (
  id      text PRIMARY KEY,               -- «парковка:зона-номер», как в приложении
  lot_id  text NOT NULL REFERENCES parking_lots(id),
  zone    text NOT NULL,
  n       int NOT NULL,
  label   text NOT NULL,
  kind    text NOT NULL CHECK (kind IN ('regular', 'ev', 'accessible')),
  UNIQUE (lot_id, zone, n)
);

CREATE TABLE bookings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref            text NOT NULL UNIQUE,
  user_id        uuid NOT NULL REFERENCES users(id),
  lot_id         text NOT NULL REFERENCES parking_lots(id),
  space_id       text NOT NULL REFERENCES parking_spaces(id),
  during         tstzrange NOT NULL CHECK (NOT isempty(during)),
  status         text NOT NULL CHECK (status IN ('confirmed', 'active', 'conflict', 'cancelled', 'completed', 'moved')),
  price          int NOT NULL CHECK (price >= 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  checked_in_at  timestamptz,
  closed_at      timestamptz,
  moved_from     uuid REFERENCES bookings(id),
  -- одно место — одна держащая бронь в любой момент времени
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (space_id WITH =, during WITH &&)
    WHERE (status IN ('confirmed', 'active', 'conflict'))
);
CREATE INDEX ON bookings (user_id);

CREATE TABLE occupancy_events (
  id        bigserial PRIMARY KEY,
  space_id  text NOT NULL REFERENCES parking_spaces(id),
  state     text NOT NULL CHECK (state IN ('occupied', 'free')),
  source    text NOT NULL CHECK (source IN ('sensor', 'camera', 'operator', 'user')),
  at        timestamptz NOT NULL DEFAULT now(),
  device_id text,
  payload   jsonb
);
CREATE INDEX ON occupancy_events (space_id, at DESC);

CREATE TABLE conflicts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id         uuid NOT NULL REFERENCES bookings(id),
  space_id           text NOT NULL REFERENCES parking_spaces(id),
  source             text NOT NULL,
  detected_at        timestamptz NOT NULL DEFAULT now(),
  status             text NOT NULL CHECK (status IN ('open', 'resolved')),
  resolution         text CHECK (resolution IN ('moved', 'refund_requested', 'operator', 'dismissed')),
  operator_requested boolean NOT NULL DEFAULT false,
  resolved_at        timestamptz
);

CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  kind        text NOT NULL CHECK (kind IN ('confirmed', 'ending', 'conflict', 'taken', 'cancelled', 'alternative', 'refund', 'operator')),
  title       text NOT NULL,
  text        text,
  booking_id  uuid REFERENCES bookings(id),
  at          timestamptz NOT NULL DEFAULT now(),
  read        boolean NOT NULL DEFAULT false
);

CREATE TABLE payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id   uuid NOT NULL REFERENCES bookings(id),
  provider     text NOT NULL,             -- 'demo' до интеграции; затем, например, 'kaspi'
  provider_ref text,                      -- id платежа у провайдера (без данных карты)
  amount       int NOT NULL CHECK (amount >= 0),
  status       text NOT NULL,             -- demo_paid | paid | refund_requested | refunded | failed | onsite
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Разграничение доступа: водитель видит только свои брони, уведомления и платежи.
-- Приложение задаёт SET app.user_id = '<uuid>' в начале транзакции.
ALTER TABLE bookings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments      ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_bookings ON bookings USING (user_id = current_setting('app.user_id')::uuid);
CREATE POLICY own_notifications ON notifications USING (user_id = current_setting('app.user_id')::uuid);
CREATE POLICY own_payments ON payments USING (booking_id IN (SELECT id FROM bookings WHERE user_id = current_setting('app.user_id')::uuid));
