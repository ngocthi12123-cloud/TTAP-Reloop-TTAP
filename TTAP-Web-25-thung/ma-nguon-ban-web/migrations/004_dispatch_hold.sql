-- ============================================================
-- Ghép tài xế theo ưu tiên và giữ lượt gửi "Chờ ghép"
--  · Ưu tiên 1: tài xế ReLoop đang bật nhận pin trong bán kính 2–3 km quanh điểm đón.
--  · Ưu tiên 2: không có ai như vậy → tài xế gần nhất còn lại; lượt gửi chuyển "Chờ ghép"
--    và tự gắn vào lần đặt xe sau của khách.
-- ============================================================

-- ---------- ReLoop: trạng thái "Chờ ghép" ----------
ALTER TABLE reloop.battery_submission DROP CONSTRAINT IF EXISTS battery_submission_status_check;
ALTER TABLE reloop.battery_submission ADD CONSTRAINT battery_submission_status_check CHECK (status IN (
  'draft', 'held', 'waiting_driver', 'picked_up', 'cancelled', 'rejected',
  'deposited', 'completed', 'on_hold', 'not_credited'
));
ALTER TABLE reloop.battery_submission
  ADD COLUMN held_at          timestamptz,   -- lúc chuyển về "Chờ ghép"
  ADD COLUMN held_reason      text,          -- vì sao tài xế chuyến đó không nhận pin
  ADD COLUMN held_trip_id     text,          -- mã chuyến Vèo đã không nhận pin
  ADD COLUMN held_count       int NOT NULL DEFAULT 0;

-- ---------- Vèo: ghi lại việc chuyến không mang pin để app khách báo rõ ----------
ALTER TABLE veo.trips
  ADD COLUMN battery_note       jsonb,       -- { submissionId, code, reason, at }
  ADD COLUMN dispatch_priority  int;         -- 1 = tài xế ReLoop trong bán kính, 2 = tài xế gần nhất còn lại
