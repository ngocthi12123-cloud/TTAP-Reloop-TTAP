-- ============================================================
-- Tài xế yêu cầu cấp túi tem → quản trị duyệt và cấp lô → tài xế đến điểm cấp lấy túi, quét kích hoạt
-- ============================================================
CREATE TABLE reloop.issue_point (
  point_id    text PRIMARY KEY,
  name        text NOT NULL,
  address     text NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  open_hours  text NOT NULL DEFAULT '08:00–17:00',
  phone       text,
  active      boolean NOT NULL DEFAULT true
);

CREATE SEQUENCE reloop.bag_request_seq;
CREATE TABLE reloop.bag_request (
  request_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text NOT NULL UNIQUE,                    -- YC-0001
  driver_id     uuid NOT NULL REFERENCES reloop.driver(driver_id),
  quantity      int NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  point_id      text NOT NULL REFERENCES reloop.issue_point(point_id),
  note          text,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN (
                  'pending',    -- chờ quản trị duyệt
                  'ready',      -- đã duyệt, lô tem chờ tài xế đến lấy
                  'collected',  -- tài xế đã nhận và kích hoạt túi
                  'rejected', 'cancelled')),
  approved_qty  int,
  batch_id      uuid REFERENCES reloop.tag_batch(batch_id),
  reject_reason text,
  ready_until   date,                                    -- hạn đến lấy túi
  created_at    timestamptz NOT NULL DEFAULT now(),
  reviewed_at   timestamptz,
  reviewed_by   uuid,
  collected_at  timestamptz
);
CREATE INDEX bag_request_driver_idx ON reloop.bag_request (driver_id, created_at DESC);
-- Mỗi tài xế chỉ có một yêu cầu đang mở
CREATE UNIQUE INDEX bag_request_open_uq ON reloop.bag_request (driver_id) WHERE status IN ('pending', 'ready');
