-- Các cột bổ sung có giá trị mặc định cho cả bản đang dùng và bản cài mới.
ALTER TABLE veo.trips ADD COLUMN battery_sync jsonb;
CREATE INDEX trips_battery_sync_pending ON veo.trips(updated_at) WHERE battery_sync IS NOT NULL;

ALTER TABLE reloop.voucher
  ADD COLUMN vehicle_scope text NOT NULL DEFAULT 'all' CHECK (vehicle_scope IN ('all','bike','car')),
  ADD COLUMN discount_pct integer CHECK (discount_pct BETWEEN 1 AND 100);
ALTER TABLE veo.promo_codes
  ADD COLUMN vehicle_scope text NOT NULL DEFAULT 'all' CHECK (vehicle_scope IN ('all','bike','car'));

-- Khi cài mới, seed chạy sau migrations. Chỉ hai ID mẫu có quy tắc cố định.
CREATE FUNCTION reloop.set_demo_voucher_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.voucher_id = 'V-BIKE10' THEN
    NEW.vehicle_scope := 'bike';
  ELSIF NEW.voucher_id = 'V-CAR20' THEN
    NEW.vehicle_scope := 'car';
    NEW.discount_pct := 20;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER demo_voucher_rules BEFORE INSERT ON reloop.voucher
  FOR EACH ROW WHEN (NEW.voucher_id IN ('V-BIKE10', 'V-CAR20'))
  EXECUTE FUNCTION reloop.set_demo_voucher_rules();

UPDATE reloop.voucher SET vehicle_scope = 'bike' WHERE voucher_id = 'V-BIKE10';
UPDATE reloop.voucher SET vehicle_scope = 'car', discount_pct = 20 WHERE voucher_id = 'V-CAR20';

-- Chỉ hiệu chỉnh mã chưa dùng và chưa giữ cho chuyến nào, có giao dịch đổi điểm tương ứng.
UPDATE veo.promo_codes AS p
SET vehicle_scope = v.vehicle_scope,
    discount_vnd = CASE WHEN v.discount_pct IS NULL THEN v.value_vnd END,
    discount_pct = v.discount_pct,
    max_vnd = CASE WHEN v.discount_pct IS NOT NULL THEN v.value_vnd END
FROM reloop.voucher_redemption AS r JOIN reloop.voucher AS v USING (voucher_id)
WHERE p.source = 'reloop' AND p.code = r.code AND p.request_id = r.redemption_id::text
  AND p.used_at IS NULL AND p.used_trip_id IS NULL AND r.used_at IS NULL
  AND v.kind = 'ride_discount' AND v.value_vnd > 0
  AND (v.voucher_id IN ('V-BIKE10','V-CAR20') OR
       (coalesce(p.discount_vnd,0) <= 0 AND coalesce(p.discount_pct,0) <= 0));

-- Tối thiểu bốn chữ số, không cắt chữ số khi bộ đếm tăng.
CREATE FUNCTION reloop.code_suffix(n bigint) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT lpad(n::text, greatest(4, length(n::text)), '0')
$$;
