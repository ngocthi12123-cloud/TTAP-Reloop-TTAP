-- ============================================================
-- GĐ3 – Thả pin vào thùng, GĐ4 – Điểm và thưởng, GĐ5 – Quản lý thùng, GĐ6 – Quản trị và hỗ trợ
-- Mỗi bảng ghi rõ FR/NFR mà nó phục vụ. Bảng/cột [MỞ RỘNG] là đề xuất thêm so với ERD.
-- ============================================================

-- ---------- Trạng thái lượt gửi: thêm "không được cộng" sau khi xác minh gian lận ----------
ALTER TABLE reloop.battery_submission DROP CONSTRAINT IF EXISTS battery_submission_status_check;
ALTER TABLE reloop.battery_submission ADD CONSTRAINT battery_submission_status_check CHECK (status IN (
  'draft', 'waiting_driver', 'picked_up', 'cancelled', 'rejected',
  'deposited',     -- đã có lệnh mở ngăn, chờ số cân
  'completed',     -- đã cân, khớp, đã cộng điểm (FR-39)
  'on_hold',       -- đã cân nhưng chờ xem xét / không khớp / bị gắn cờ (FR-41)
  'not_credited'   -- đã xác minh: không cộng điểm và thưởng (FR-41, FR-56)
));
ALTER TABLE reloop.battery_submission
  ADD COLUMN measured_grams    int,
  ADD COLUMN reconcile_result  text CHECK (reconcile_result IN ('match', 'review', 'mismatch')),
  ADD COLUMN deviation_pct     numeric(6,2),
  ADD COLUMN bin_id            text,
  ADD COLUMN deposited_at      timestamptz,
  ADD COLUMN closed_at         timestamptz,
  ADD COLUMN flagged           boolean NOT NULL DEFAULT false,
  ADD COLUMN overdue_notified_at timestamptz,          -- FR-32: đã nhắc thả pin
  ADD COLUMN config_version    int;                    -- NFR-25: phiên bản cấu hình dùng khi tạo lượt

ALTER TABLE reloop.customer
  ADD COLUMN disabled_at timestamptz;                  -- FR-61
ALTER TABLE reloop.driver
  ADD COLUMN locked_until timestamptz;                 -- FR-56: khóa quyền EcoBattery có thời hạn

-- ---------- GĐ5: Thùng thu gom (FR-48, 49, 50) ----------
CREATE TABLE reloop.bin (
  bin_id           text PRIMARY KEY,                        -- ví dụ BIN-BT03
  qr_code          text NOT NULL UNIQUE,                    -- mã QR dán trên thùng
  name             text NOT NULL,
  lat              double precision NOT NULL,
  lng              double precision NOT NULL,
  open_from        time,                                    -- NULL = mở 24/7
  open_to          time,
  capacity_grams   int NOT NULL CHECK (capacity_grams > 0), -- sức chứa theo kg (lưu gram)
  fill_grams       int NOT NULL DEFAULT 0,                  -- tổng số cân từ lần dọn gần nhất (FR-49)
  hidden           boolean NOT NULL DEFAULT false,          -- tạm ẩn khỏi gợi ý khi đầy
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  last_cleaned_at  timestamptz NOT NULL DEFAULT now(),
  device_secret    text NOT NULL,                           -- [MỞ RỘNG] khóa HMAC riêng của thiết bị thùng (NFR-13)
  last_seen_at     timestamptz,                             -- lần cuối thùng gọi lên
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reloop.bin_compartment (
  bin_id     text NOT NULL REFERENCES reloop.bin(bin_id) ON DELETE CASCADE,
  slot       int NOT NULL CHECK (slot BETWEEN 1 AND 8),
  bin_group  text NOT NULL,                                 -- nhóm pin, khớp battery_type.bin_group
  PRIMARY KEY (bin_id, slot)
);

CREATE TABLE reloop.bin_cleaning (
  cleaning_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bin_id          text NOT NULL REFERENCES reloop.bin(bin_id),
  removed_grams   int NOT NULL CHECK (removed_grams >= 0),
  fill_before     int NOT NULL,
  collector       text,
  cleaned_at      timestamptz NOT NULL DEFAULT now(),
  admin_id        uuid REFERENCES reloop.admin(admin_id)
);

-- ---------- GĐ3: Phiên thả, lệnh mở ngăn, bản tin cân (FR-33 – 38) ----------
CREATE TABLE reloop.deposit_session (
  session_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id    uuid NOT NULL REFERENCES reloop.driver(driver_id),
  bin_id       text NOT NULL REFERENCES reloop.bin(bin_id),
  opened_at    timestamptz NOT NULL DEFAULT now(),
  distance_m   int NOT NULL,
  lat          double precision,                            -- vị trí chỉ lưu ở hồ sơ nghiệp vụ (NFR-18)
  lng          double precision,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'abandoned')),
  closed_at    timestamptz
);

CREATE SEQUENCE reloop.command_code_seq;
CREATE TABLE reloop.bin_command (
  command_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code               text NOT NULL UNIQUE,                  -- CMD-0418, thùng trả lại theo mã này (NFR-14)
  client_request_id  text NOT NULL UNIQUE,                  -- app gửi lại cùng mã → nhận lại đúng lệnh cũ, không tạo lệnh mới
  session_id         uuid NOT NULL REFERENCES reloop.deposit_session(session_id),
  bin_id             text NOT NULL REFERENCES reloop.bin(bin_id),
  slot               int NOT NULL,
  submission_id      uuid NOT NULL REFERENCES reloop.battery_submission(submission_id),
  qr_tag_id          uuid NOT NULL REFERENCES reloop.qr_tag(qr_tag_id),
  status             text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'opened', 'failed', 'weighed', 'abandoned')),
  sent_at            timestamptz NOT NULL DEFAULT now(),
  delivered_at       timestamptz,                           -- thùng đã lấy lệnh
  acked_at           timestamptz,                           -- thùng xác nhận mở ngăn
  weighed_at         timestamptz
);
-- Mỗi lượt gửi chỉ có một lệnh đang hiệu lực: không bao giờ mở ngăn hai lần cho cùng túi (NFR-14)
CREATE UNIQUE INDEX bin_command_one_active ON reloop.bin_command (submission_id) WHERE status IN ('sent', 'opened', 'weighed');

CREATE TABLE reloop.weigh_message (
  message_id     text PRIMARY KEY,                          -- mã bản tin do thùng tạo: gửi lại 10 lần vẫn chỉ ghi 1 lần (NFR-09)
  bin_id         text NOT NULL,
  command_code   text,
  qr_code        text,
  grams          int,
  measured_at    timestamptz,
  received_at    timestamptz NOT NULL DEFAULT now(),
  result         text NOT NULL CHECK (result IN ('applied', 'rejected')),
  reason         text
);

-- Chứng từ điện tử: mỗi lượt đã đóng có đúng một chứng từ (FR-38, NFR-10)
CREATE SEQUENCE reloop.doc_code_seq;
CREATE TABLE reloop.handover_doc (
  doc_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE,
  submission_id  uuid NOT NULL UNIQUE REFERENCES reloop.battery_submission(submission_id),
  payload        jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------- GĐ4: Điểm, thưởng, tạm giữ (FR-39 – 47) ----------
-- Sổ điểm của khách. ref_key duy nhất → xử lý cùng kết quả 10 lần chỉ cộng 1 lần (NFR-11).
CREATE TABLE reloop.point_entry (
  entry_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id    uuid NOT NULL REFERENCES reloop.customer(customer_id),
  delta          int NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('earn', 'redeem', 'adjust', 'refund')),
  ref_key        text NOT NULL UNIQUE,
  submission_id  uuid REFERENCES reloop.battery_submission(submission_id),
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX point_entry_customer_idx ON reloop.point_entry (customer_id, created_at DESC);

-- Thưởng của tài xế (đồng). Chỉ đưa vào đợt chi khi chưa có payout_id.
CREATE TABLE reloop.reward_entry (
  entry_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id      uuid NOT NULL REFERENCES reloop.driver(driver_id),
  amount         int NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('reward', 'adjust')),
  ref_key        text NOT NULL UNIQUE,
  submission_id  uuid REFERENCES reloop.battery_submission(submission_id),
  payout_id      uuid,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reward_entry_driver_idx ON reloop.reward_entry (driver_id, created_at DESC);

-- Khoản tạm giữ: không làm tăng điểm khả dụng hoặc tiền có thể chi (FR-41, NFR-11)
CREATE TABLE reloop.reward_hold (
  hold_id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id    uuid NOT NULL UNIQUE REFERENCES reloop.battery_submission(submission_id),
  customer_points  int NOT NULL,
  driver_reward    int NOT NULL,
  reason           text NOT NULL,
  status           text NOT NULL DEFAULT 'held' CHECK (status IN ('held', 'released', 'cancelled')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz,
  resolved_by      uuid REFERENCES reloop.admin(admin_id),
  resolution_note  text
);

-- Voucher tài trợ và mã giảm chuyến (FR-44, 45)
CREATE TABLE reloop.voucher (
  voucher_id      text PRIMARY KEY,
  name            text NOT NULL,
  sponsor         text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('ride_discount', 'partner')),
  points_cost     int NOT NULL CHECK (points_cost > 0),
  value_vnd       int NOT NULL DEFAULT 0,                   -- giá trị để tính chi phí mỗi kg (FR-54)
  quantity_total  int,                                      -- NULL = không giới hạn
  quantity_left   int,                                      -- trừ trong cùng giao dịch đổi (NFR-12)
  valid_to        date NOT NULL,
  conditions      text,
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (quantity_left IS NULL OR quantity_left >= 0)
);

CREATE TABLE reloop.voucher_redemption (
  redemption_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_id     text NOT NULL REFERENCES reloop.voucher(voucher_id),
  customer_id    uuid NOT NULL REFERENCES reloop.customer(customer_id),
  code           text NOT NULL UNIQUE,
  points         int NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  used_at        timestamptz                                 -- do đơn vị chấp nhận báo về (FR-54)
);

-- Đợt chi thưởng gửi Vèo (FR-47, NFR-15)
CREATE TABLE reloop.payout_batch (
  payout_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE,
  request_id     text NOT NULL UNIQUE,                      -- mã giao dịch giữ nguyên khi gửi lại
  period_from    date NOT NULL,
  period_to      date NOT NULL,
  total_amount   int NOT NULL,
  driver_count   int NOT NULL,
  status         text NOT NULL CHECK (status IN ('ready', 'sent', 'unknown', 'confirmed', 'failed')),
  attempts       int NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  sent_at        timestamptz,
  confirmed_at   timestamptz,
  partner_ref    text
);
ALTER TABLE reloop.reward_entry ADD CONSTRAINT reward_entry_payout_fk FOREIGN KEY (payout_id) REFERENCES reloop.payout_batch(payout_id);

-- ---------- GĐ6: Khiếu nại, gian lận, quản trị (FR-51 – 61) ----------
CREATE SEQUENCE reloop.complaint_code_seq;
CREATE TABLE reloop.complaint (
  complaint_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,
  submission_id    uuid NOT NULL REFERENCES reloop.battery_submission(submission_id),
  filed_by_role    text NOT NULL CHECK (filed_by_role IN ('customer', 'driver')),
  filed_by_id      uuid NOT NULL,
  reason           text NOT NULL CHECK (reason IN ('not_credited', 'wrong_weight', 'driver_issue', 'other')),
  description      text NOT NULL,
  status           text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'processing', 'accepted', 'rejected')),
  points_adjust    int,
  resolution_note  text,
  resolved_by      uuid REFERENCES reloop.admin(admin_id),
  resolved_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
-- Một lượt gửi chỉ có một khiếu nại đang mở của mỗi người
CREATE UNIQUE INDEX complaint_one_open ON reloop.complaint (submission_id, filed_by_id) WHERE status IN ('new', 'processing');

CREATE SEQUENCE reloop.fraud_code_seq;
CREATE TABLE reloop.fraud_alert (
  alert_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text NOT NULL UNIQUE,
  rule          text NOT NULL,
  subject_type  text NOT NULL CHECK (subject_type IN ('driver', 'customer')),
  subject_id    uuid NOT NULL,
  score         int NOT NULL CHECK (score BETWEEN 0 AND 100),
  evidence      jsonb NOT NULL,
  submission_ids uuid[] NOT NULL DEFAULT '{}',
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'confirmed', 'dismissed')),
  note          text,
  lock_days     int,
  resolved_by   uuid REFERENCES reloop.admin(admin_id),
  resolved_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX fraud_one_open ON reloop.fraud_alert (rule, subject_type, subject_id) WHERE status = 'open';

-- Phiên quản trị: đăng xuất là thu hồi ngay ở máy chủ (NFR-19)
CREATE TABLE reloop.admin_session (
  session_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id     uuid NOT NULL REFERENCES reloop.admin(admin_id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  user_agent   text
);
-- Bước 2 lớp và đặt lại mật khẩu (FR-51). Chỉ lưu băm của mã.
CREATE TABLE reloop.admin_challenge (
  challenge_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id      uuid NOT NULL REFERENCES reloop.admin(admin_id),
  purpose       text NOT NULL CHECK (purpose IN ('login_otp', 'password_reset')),
  code_hash     text NOT NULL,
  attempts      int NOT NULL DEFAULT 0,
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE reloop.admin
  ADD COLUMN failed_logins int NOT NULL DEFAULT 0,
  ADD COLUMN locked_until timestamptz;

-- Lịch sử cấu hình: mỗi lần lưu là một phiên bản mới (FR-52, NFR-25)
CREATE TABLE reloop.config_version (
  version     int PRIMARY KEY,
  snapshot    jsonb NOT NULL,
  admin_id    uuid REFERENCES reloop.admin(admin_id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Yêu cầu xóa dữ liệu (FR-61)
CREATE TABLE reloop.data_deletion_request (
  request_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id   uuid NOT NULL REFERENCES reloop.customer(customer_id),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz
);

-- Ảnh sự cố lưu mã hóa (NFR-17). Thay cho photo_url công khai.
ALTER TABLE reloop.battery_incident ADD COLUMN photo_file text, ADD COLUMN status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'resolved')),
  ADD COLUMN client_incident_id text UNIQUE;

-- Giám sát dịch vụ mỗi phút (NFR-04)
CREATE TABLE reloop.health_check (
  checked_at  timestamptz NOT NULL DEFAULT now(),
  service     text NOT NULL,
  ok          boolean NOT NULL,
  ms          int NOT NULL,
  detail      text
);
CREATE INDEX health_check_idx ON reloop.health_check (service, checked_at DESC);

-- Truy vết nhanh theo lượt gửi (NFR-24)
CREATE INDEX audit_detail_submission_idx ON reloop.audit_log ((detail->>'submissionId'));

-- ---------- Vèo: mã giảm chuyến do ReLoop yêu cầu cấp và đợt chi thưởng ----------
CREATE TABLE veo.promo_codes (
  code          text PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES veo.users(id),
  title         text NOT NULL,
  discount_vnd  int,
  discount_pct  int,
  max_vnd       int,
  source        text NOT NULL,
  request_id    text NOT NULL UNIQUE,                       -- ReLoop gửi lại cùng mã → không cấp hai lần
  valid_to      date NOT NULL,
  used_trip_id  uuid,
  used_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE veo.driver_payouts (
  request_id    text PRIMARY KEY,                           -- idempotent theo mã giao dịch (NFR-15)
  partner       text NOT NULL,
  total_amount  int NOT NULL,
  items         jsonb NOT NULL,
  partner_ref   text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE veo.wallet_entries (
  entry_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES veo.users(id),
  amount      int NOT NULL,
  note        text NOT NULL,
  ref         text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE veo.trips ADD COLUMN promo_code text, ADD COLUMN discount_vnd int NOT NULL DEFAULT 0;

-- ---------- Báo lỗi tem khi không quét được, nhập mã tay (Figma D4b, A12) ----------
ALTER TABLE reloop.qr_tag DROP CONSTRAINT IF EXISTS qr_tag_status_check;
ALTER TABLE reloop.qr_tag ADD CONSTRAINT qr_tag_status_check CHECK (status IN ('issued', 'empty', 'assigned', 'used', 'disabled', 'reported'));
ALTER TABLE reloop.qr_tag
  ADD COLUMN reported_reason text,                 -- lý do tài xế báo lỗi tem
  ADD COLUMN reported_photo  text,                 -- ảnh tem lưu mã hóa (NFR-17)
  ADD COLUMN reported_at     timestamptz,
  ADD COLUMN status_before_report text;            -- để mở khóa về đúng trạng thái cũ
ALTER TABLE reloop.scan_event ADD COLUMN manual boolean NOT NULL DEFAULT false;   -- mã nhập tay thay vì quét camera

-- Tài xế xác nhận khai báo của khách đúng trước khi nhận túi (Figma R1)
ALTER TABLE reloop.battery_submission ADD COLUMN declaration_checked_at timestamptz;

-- ---------- Vèo: phương thức thanh toán chuyến và ví tài xế ----------
ALTER TABLE veo.trips
  ADD COLUMN payment_method text NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'transfer')),
  ADD COLUMN paid_at        timestamptz,
  ADD COLUMN payment_ref    text;
ALTER TABLE veo.drivers
  ADD COLUMN bank_name      text,
  ADD COLUMN bank_account   text;
CREATE TABLE veo.bank_transactions (
  txn_id      text PRIMARY KEY,                       -- mã giao dịch từ ngân hàng: nhận lại cùng mã không ghi hai lần
  amount      int NOT NULL,
  memo        text NOT NULL,
  trip_id     uuid REFERENCES veo.trips(id),
  received_at timestamptz NOT NULL DEFAULT now()
);
