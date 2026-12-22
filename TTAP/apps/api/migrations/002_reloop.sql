-- ============================================================
-- Dịch vụ EcoBattery / ReLoop Battery
-- Tên bảng và cột bám theo "Thiết kế dữ liệu EcoBattery" (bản Revised, 26 bảng).
-- Bước này dựng các bảng của GĐ1–2 (khách gửi pin, tài xế nhận pin) + bảng nền.
-- Bảng/cột đánh dấu [MỞ RỘNG] là đề xuất thêm so với ERD, cần nhóm duyệt.
-- ============================================================
CREATE SCHEMA IF NOT EXISTS reloop;

-- ---------- Cụm 01: Khách hàng và chuyến đi ----------
CREATE TABLE reloop.customer (
  customer_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_customer_id  text NOT NULL UNIQUE,         -- mã tài khoản bên Vèo (FR-01)
  customer_name         text,                         -- để trống: ReLoop không nhận tên (NFR-22 bản activity)
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'disabled')),
  terms_accepted_at     timestamptz,                  -- FR-02
  terms_version         text,                         -- [MỞ RỘNG] phiên bản điều khoản đã đồng ý
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reloop.driver (
  driver_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_driver_id  text NOT NULL UNIQUE,
  driver_name         text,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked'))
);

-- [MỞ RỘNG] Hồ sơ tham gia chương trình của tài xế (FR-14, 15, 16, 20, 22)
CREATE TABLE reloop.driver_program (
  driver_id         uuid PRIMARY KEY REFERENCES reloop.driver(driver_id),
  vehicle_type      text NOT NULL CHECK (vehicle_type IN ('bike', 'car')),
  areas             text[] NOT NULL,
  status            text NOT NULL CHECK (status IN ('enrolled', 'pending_review', 'active', 'rejected', 'paused', 'left')),
  quiz_score        int,
  quiz_passed_at    timestamptz,
  cert_expires_at   timestamptz,
  accepting_pins    boolean NOT NULL DEFAULT false,
  reviewed_by       uuid,
  reviewed_at       timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reloop.trip (
  trip_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_trip_id  text NOT NULL UNIQUE,
  customer_id       uuid NOT NULL REFERENCES reloop.customer(customer_id),
  driver_id         uuid REFERENCES reloop.driver(driver_id),
  trip_status       text NOT NULL
);

-- ---------- Cụm 02: Gửi pin và truy vết ----------
CREATE TABLE reloop.battery_type (
  battery_type_id  text PRIMARY KEY,
  type_name        text NOT NULL,
  unit_weight      int NOT NULL CHECK (unit_weight > 0),   -- gram/viên (giá trị tham chiếu)
  bin_group        text NOT NULL,                          -- [MỞ RỘNG] nhóm ngăn trong thùng (FR-34)
  accepted         boolean NOT NULL DEFAULT true
);

CREATE SEQUENCE reloop.submission_code_seq;

CREATE TABLE reloop.battery_submission (
  submission_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                text NOT NULL UNIQUE,                       -- [MỞ RỘNG] mã hiển thị S-MMDD-NNNN
  customer_id         uuid NOT NULL REFERENCES reloop.customer(customer_id),
  trip_id             uuid UNIQUE REFERENCES reloop.trip(trip_id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  status              text NOT NULL CHECK (status IN (
                        'draft',           -- đã khai báo, chưa gắn chuyến / lưu cho chuyến sau (FR-13)
                        'waiting_driver',  -- Chờ tài xế nhận (FR-11)
                        'picked_up',       -- Tài xế đã nhận pin (FR-24, 27)
                        'cancelled',       -- khách hủy (FR-12)
                        'rejected',        -- tài xế từ chối nhận (FR-26)
                        'deposited', 'completed', 'on_hold')),  -- dành cho GĐ3–4
  safety_confirmed    boolean NOT NULL,
  safety_confirmed_at timestamptz,                                  -- [MỞ RỘNG]
  estimated_grams     int NOT NULL,                                 -- [MỞ RỘNG] FR-10
  estimated_points    int NOT NULL,                                 -- [MỞ RỘNG] FR-10
  assigned_driver_id  uuid REFERENCES reloop.driver(driver_id),     -- [MỞ RỘNG] tài xế được phân công (FR-25)
  reject_reason       text,                                         -- [MỞ RỘNG] FR-26
  version             int NOT NULL DEFAULT 1,                       -- [MỞ RỘNG] khóa lạc quan cho NFR-07
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT safety_required CHECK (safety_confirmed)
);
CREATE INDEX submission_customer_idx ON reloop.battery_submission (customer_id, created_at DESC);

CREATE TABLE reloop.submission_detail (
  submission_id    uuid NOT NULL REFERENCES reloop.battery_submission(submission_id) ON DELETE CASCADE,
  battery_type_id  text NOT NULL REFERENCES reloop.battery_type(battery_type_id),
  quantity         int NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (submission_id, battery_type_id)
);

-- [MỞ RỘNG] Lô túi cấp cho tài xế tại điểm phát (FR-17)
CREATE TABLE reloop.tag_batch (
  batch_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL UNIQUE,
  driver_id    uuid NOT NULL REFERENCES reloop.driver(driver_id),
  issue_point  text NOT NULL,
  issued_at    timestamptz NOT NULL DEFAULT now(),
  issued_by    uuid
);

CREATE TABLE reloop.qr_tag (
  qr_tag_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id    uuid UNIQUE REFERENCES reloop.battery_submission(submission_id),  -- UK: một túi ↔ một lượt (NFR-08)
  driver_id        uuid NOT NULL REFERENCES reloop.driver(driver_id),
  qr_code          text NOT NULL UNIQUE,
  status           text NOT NULL CHECK (status IN ('issued', 'empty', 'assigned', 'used', 'disabled')),
  received_at      timestamptz NOT NULL DEFAULT now(),
  batch_id         uuid REFERENCES reloop.tag_batch(batch_id),   -- [MỞ RỘNG]
  activated_at     timestamptz,                                  -- [MỞ RỘNG]
  disabled_reason  text                                          -- [MỞ RỘNG] lost / damaged (FR-19)
);

-- [MỞ RỘNG] Mỗi lượt quét túi: thời gian, vị trí, kết quả (FR-25, 28; NFR-06, 07, 24)
CREATE TABLE reloop.scan_event (
  scan_id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_scan_id   text NOT NULL UNIQUE,          -- khóa chống xử lý trùng khi đồng bộ lại
  driver_id        uuid NOT NULL REFERENCES reloop.driver(driver_id),
  qr_code          text NOT NULL,
  submission_id    uuid REFERENCES reloop.battery_submission(submission_id),
  scanned_at       timestamptz NOT NULL,
  received_at      timestamptz NOT NULL DEFAULT now(),
  lat              double precision,              -- vị trí chỉ lưu ở hồ sơ nghiệp vụ (NFR-18)
  lng              double precision,
  offline          boolean NOT NULL DEFAULT false,
  result           text NOT NULL CHECK (result IN ('accepted', 'rejected')),
  reason           text
);

CREATE TABLE reloop.battery_incident (
  incident_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id  uuid REFERENCES reloop.battery_submission(submission_id),  -- ERD bắt buộc; để NULL cho sự cố chưa gắn lượt [MỞ RỘNG]
  driver_id      uuid NOT NULL REFERENCES reloop.driver(driver_id),
  incident_type  text NOT NULL CHECK (incident_type IN ('hot', 'leak', 'fire')),
  photo_url      text,
  lat            double precision,
  lng            double precision,
  reported_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------- Cụm 04: Quy tắc điểm (dùng cho ước tính FR-10) ----------
CREATE TABLE reloop.point_rule (
  rule_id          text PRIMARY KEY,
  rule_name        text NOT NULL,
  points_per_gram  numeric(8,3) NOT NULL,
  reward_per_gram  numeric(8,3) NOT NULL,
  effective_from   date NOT NULL,
  effective_to     date NOT NULL
);

-- ---------- Cụm 05: Quản trị và kiểm soát ----------
CREATE TABLE reloop.admin (
  admin_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_name     text NOT NULL,
  email          text NOT NULL UNIQUE,
  role           text NOT NULL CHECK (role IN ('admin', 'reviewer', 'operator')),
  status         text NOT NULL DEFAULT 'active',
  password_hash  text NOT NULL                   -- [MỞ RỘNG]
);

CREATE TABLE reloop.audit_log (
  log_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id      uuid REFERENCES reloop.admin(admin_id),
  actor         text NOT NULL,                   -- [MỞ RỘNG] customer:<id> / driver:<id> / partner:veo / system
  action        text NOT NULL,
  target_table  text NOT NULL,
  target_id     text NOT NULL,
  detail        jsonb NOT NULL DEFAULT '{}',     -- [MỞ RỘNG] không chứa mật khẩu, token, tọa độ (NFR-18)
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_target_idx ON reloop.audit_log (target_table, target_id, created_at);

-- [MỞ RỘNG] Cấu hình đổi được không cần sửa mã (FR-52, NFR-25)
CREATE TABLE reloop.config (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- [MỞ RỘNG] Khu vực hỗ trợ để Vèo biết khi nào hiện nút "Gửi pin cũ" (FR-04)
CREATE TABLE reloop.service_area (
  area_id     text PRIMARY KEY,
  name        text NOT NULL,
  center_lat  double precision NOT NULL,
  center_lng  double precision NOT NULL,
  radius_km   double precision NOT NULL,
  active      boolean NOT NULL DEFAULT true
);
