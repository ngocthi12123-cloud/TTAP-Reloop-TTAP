-- ============================================================
-- Tài khoản tự đăng ký: số điện thoại (xác minh OTP) → Gmail + mật khẩu.
-- Lần sau đăng nhập bằng Gmail + mật khẩu.
-- ============================================================
ALTER TABLE veo.users
  ADD COLUMN email          text,
  ADD COLUMN password_hash  text;
CREATE UNIQUE INDEX users_email_uq ON veo.users (lower(email)) WHERE email IS NOT NULL;

-- Tài xế mới đăng ký phải chờ duyệt hồ sơ (Figma DR5); tài xế mẫu đã được duyệt
ALTER TABLE veo.drivers
  ADD COLUMN status   text NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active')),
  ADD COLUMN profile  jsonb;           -- ngày sinh, CCCD, địa chỉ, GPLX, khu vực chạy (Figma DR2–DR4)
