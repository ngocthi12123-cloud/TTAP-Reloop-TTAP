-- Duyệt hồ sơ tài xế tự đăng ký trên web quản trị (thay cho nút giả lập trong app)
ALTER TABLE veo.drivers DROP CONSTRAINT IF EXISTS drivers_status_check;
ALTER TABLE veo.drivers ADD CONSTRAINT drivers_status_check CHECK (status IN ('pending', 'active', 'rejected'));
ALTER TABLE veo.drivers
  ADD COLUMN reviewed_at  timestamptz,
  ADD COLUMN reviewed_by  text,          -- người duyệt bên web quản trị
  ADD COLUMN review_note  text;          -- lý do khi từ chối, tài xế thấy trong app
