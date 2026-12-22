-- Không tự ý hủy các chuyến cũ bị trùng. API còn khóa dòng tài xế trước khi nhận.
DO $$
BEGIN
  IF EXISTS (SELECT driver_id FROM veo.trips WHERE driver_id IS NOT NULL
      AND status IN ('assigned','arrived','in_progress') GROUP BY driver_id HAVING count(*) > 1) THEN
    RAISE WARNING 'Có tài xế đang giữ nhiều chuyến từ bản cũ. Kiểm tra các chuyến trước khi tạo chỉ mục trips_one_active_driver.';
  ELSE
    CREATE UNIQUE INDEX trips_one_active_driver ON veo.trips(driver_id)
      WHERE status IN ('assigned','arrived','in_progress');
  END IF;
END $$;

-- Mã được giữ bằng used_trip_id. Chỉ ghi thời điểm dùng khi hoàn thành chuyến.
UPDATE veo.promo_codes p SET used_trip_id = NULL, used_at = NULL
  FROM veo.trips t WHERE p.used_trip_id = t.id AND t.status IN ('cancelled','no_driver')
    AND NOT EXISTS (SELECT 1 FROM veo.trips done WHERE done.promo_code = p.code AND done.status = 'completed');

-- Cập nhật cùng giao dịch với chuyến, kể cả khi máy chủ tự kết thúc tìm xe.
CREATE FUNCTION veo.finish_trip_promo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'completed' THEN
    UPDATE veo.promo_codes SET used_at = now() WHERE code = NEW.promo_code AND used_trip_id = NEW.id;
  ELSIF NEW.status IN ('cancelled','no_driver') THEN
    UPDATE veo.promo_codes SET used_trip_id = NULL, used_at = NULL WHERE code = NEW.promo_code AND used_trip_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finish_trip_promo AFTER UPDATE OF status ON veo.trips
FOR EACH ROW WHEN (NEW.promo_code IS NOT NULL AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION veo.finish_trip_promo();
