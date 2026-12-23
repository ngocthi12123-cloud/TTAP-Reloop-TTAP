-- ============================================================
-- Khách tự mang pin đến thùng: quét mã thùng tại chỗ (GPS gần thùng) → thùng mở ngăn → cân → cộng điểm Eco.
-- Không có tài xế, không có tem túi: thùng nhận "mã lượt gửi" thay cho mã tem trong lệnh mở ngăn.
-- ============================================================
ALTER TABLE reloop.battery_submission DROP CONSTRAINT IF EXISTS battery_submission_status_check;
ALTER TABLE reloop.battery_submission ADD CONSTRAINT battery_submission_status_check CHECK (status IN (
  'draft', 'held', 'waiting_driver', 'picked_up', 'dropping', 'cancelled', 'rejected',
  'deposited', 'completed', 'on_hold', 'not_credited'
));
ALTER TABLE reloop.battery_submission ADD COLUMN self_drop boolean NOT NULL DEFAULT false;

-- Phiên thả có thể của tài xế HOẶC của khách
ALTER TABLE reloop.deposit_session ALTER COLUMN driver_id DROP NOT NULL;
ALTER TABLE reloop.deposit_session ADD COLUMN customer_id uuid REFERENCES reloop.customer(customer_id);
ALTER TABLE reloop.deposit_session ADD CONSTRAINT deposit_session_one_actor CHECK ((driver_id IS NULL) <> (customer_id IS NULL));

-- Lệnh mở ngăn cho khách tự thả không gắn tem
ALTER TABLE reloop.bin_command ALTER COLUMN qr_tag_id DROP NOT NULL;
