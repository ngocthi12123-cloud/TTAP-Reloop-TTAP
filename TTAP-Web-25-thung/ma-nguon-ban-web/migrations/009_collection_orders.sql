-- ============================================================
-- Thùng gần đầy → lệnh thu gom gửi đơn vị thu gom → đơn vị nhận lệnh, đến lấy pin, quét mã thùng, nhập kg → thùng về 0%
-- ============================================================
CREATE TABLE reloop.collector (
  collector_id  text PRIMARY KEY,                 -- DV-01
  name          text NOT NULL,
  phone         text NOT NULL,
  email         text,
  areas         text[] NOT NULL DEFAULT '{}',     -- mã khu vực phụ trách; rỗng = mọi khu vực
  active        boolean NOT NULL DEFAULT true
);

-- Tài khoản đăng nhập web của đơn vị thu gom (dùng chung đăng nhập 2 lớp với quản trị, chỉ thấy trang Lệnh thu gom)
ALTER TABLE reloop.admin DROP CONSTRAINT IF EXISTS admin_role_check;
ALTER TABLE reloop.admin ADD CONSTRAINT admin_role_check CHECK (role IN ('admin', 'reviewer', 'operator', 'collector'));
ALTER TABLE reloop.admin ADD COLUMN collector_id text REFERENCES reloop.collector(collector_id);

CREATE SEQUENCE reloop.collection_seq;
CREATE TABLE reloop.collection_order (
  order_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,                       -- TG-0001
  bin_id           text NOT NULL REFERENCES reloop.bin(bin_id),
  collector_id     text NOT NULL REFERENCES reloop.collector(collector_id),
  status           text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'accepted', 'collected', 'cancelled')),
  trigger          text NOT NULL CHECK (trigger IN ('auto', 'admin')),
  fill_grams_at    int NOT NULL,
  fill_pct_at      int NOT NULL,
  note             text,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  accepted_at      timestamptz,
  collected_at     timestamptz,
  collected_grams  int,
  cleaning_id      uuid REFERENCES reloop.bin_cleaning(cleaning_id)
);
CREATE UNIQUE INDEX collection_order_open_uq ON reloop.collection_order (bin_id) WHERE status IN ('sent', 'accepted');
