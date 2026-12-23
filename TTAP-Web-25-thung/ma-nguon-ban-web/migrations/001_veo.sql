-- ============================================================
-- Nền tảng Vèo (app gọi xe). Đây là phía "app gọi xe chính".
-- ReLoop không đọc trực tiếp schema này; hai bên nói chuyện qua API tích hợp.
-- ============================================================
CREATE SCHEMA IF NOT EXISTS veo;

CREATE TABLE veo.users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone       text NOT NULL UNIQUE,
  name        text NOT NULL,
  role        text NOT NULL CHECK (role IN ('customer', 'driver')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE veo.drivers (
  user_id       uuid PRIMARY KEY REFERENCES veo.users(id),
  vehicle_type  text NOT NULL CHECK (vehicle_type IN ('bike', 'car4', 'car7')),
  vehicle_name  text NOT NULL,
  plate         text NOT NULL,
  rating        numeric(2,1) NOT NULL DEFAULT 5.0,
  online        boolean NOT NULL DEFAULT false,
  lat           double precision,
  lng           double precision,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE veo.otp_codes (
  phone       text PRIMARY KEY,
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  attempts    int NOT NULL DEFAULT 0
);

CREATE SEQUENCE veo.trip_code_seq START 88200;

CREATE TABLE veo.trips (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                  text NOT NULL UNIQUE DEFAULT ('V-' || nextval('veo.trip_code_seq')),
  customer_id           uuid NOT NULL REFERENCES veo.users(id),
  driver_id             uuid REFERENCES veo.users(id),
  vehicle_type          text NOT NULL CHECK (vehicle_type IN ('bike', 'car4', 'car7')),
  pickup                jsonb NOT NULL,
  dropoff               jsonb NOT NULL,
  distance_km           numeric(6,2) NOT NULL,
  fare                  int NOT NULL,
  status                text NOT NULL CHECK (status IN ('searching', 'assigned', 'arrived', 'in_progress', 'completed', 'cancelled', 'no_driver')),
  reloop_submission_id  uuid,          -- mã lượt gửi phía ReLoop (nếu khách gửi pin)
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trips_customer_idx ON veo.trips (customer_id, created_at DESC);

CREATE TABLE veo.trip_offers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id     uuid NOT NULL REFERENCES veo.trips(id),
  driver_id   uuid NOT NULL REFERENCES veo.users(id),
  status      text NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'expired')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trip_id, driver_id)
);

-- Quyền người dùng đã cấp cho từng miniapp (do app chủ quản lý)
CREATE TABLE veo.miniapp_grants (
  user_id     uuid NOT NULL REFERENCES veo.users(id),
  app_id      text NOT NULL,
  scopes      text[] NOT NULL,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz,
  PRIMARY KEY (user_id, app_id)
);

CREATE TABLE veo.notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES veo.users(id),
  source      text NOT NULL,           -- 'veo' hoặc mã miniapp, ví dụ 'reloop'
  title       text NOT NULL,
  body        text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz
);
CREATE INDEX notifications_user_idx ON veo.notifications (user_id, created_at DESC);
