-- Chỉ trình mô phỏng đánh dấu khi lấy lệnh. Lệnh đã giao cho thiết bị thật
-- hoặc bản cũ không có dấu này và không được nhận lại.
ALTER TABLE reloop.bin_command ADD COLUMN sim_claimed_at timestamptz;
CREATE INDEX bin_command_in_flight ON reloop.bin_command(bin_id)
  WHERE status IN ('sent', 'opened');

-- Bản trước còn giữ cờ tự thả khi khách đã hủy lệnh hoặc chuyển sang gửi theo xe.
UPDATE reloop.battery_submission SET self_drop = false
WHERE self_drop AND (status IN ('draft','held','waiting_driver','picked_up') OR assigned_driver_id IS NOT NULL);
