-- ============================================================
-- Web quản trị riêng của Vèo: nhân viên vận hành Vèo duyệt hồ sơ đăng ký tài xế (ReLoop không còn xem CCCD, GPLX của tài xế Vèo).
-- Tài xế đổi ảnh đại diện / cập nhật giấy tờ sau khi đã duyệt → Vèo thấy cờ "giấy tờ cập nhật" để xem lại.
-- ============================================================
CREATE TABLE veo.staff (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL,
  name           text NOT NULL,
  password_hash  text NOT NULL,
  active         boolean NOT NULL DEFAULT true,
  failed_logins  int NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX staff_email_uq ON veo.staff (lower(email));

ALTER TABLE veo.drivers ADD COLUMN docs_checked_at timestamptz;
