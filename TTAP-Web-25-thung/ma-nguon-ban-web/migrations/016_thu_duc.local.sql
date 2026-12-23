-- Vùng đón theo ghim của khách. Vị trí thùng dùng tâm khu Him Lam Phú Đông
-- (OpenStreetMap, way 915122974), chưa phải vị trí đo thực địa ở số nhà 47.
-- Chỉ chạy một lần, trong cùng giao dịch với bản ghi schema_migrations.
INSERT INTO reloop.service_area (area_id, name, center_lat, center_lng, radius_km, active)
VALUES ('TD', 'Thủ Đức – Him Lam Phú Đông', 10.86715, 106.75500, 3, true);

INSERT INTO reloop.bin (bin_id, qr_code, name, lat, lng, capacity_grams, device_secret)
VALUES ('BIN-TD01', 'BIN-TD01', '47 Đường C, Him Lam Phú Đông, Dĩ An, Bình Dương',
        10.8673586, 106.7547046, 30000, 'dev-bin-secret-BIN-TD01');

INSERT INTO reloop.bin_compartment (bin_id, slot, bin_group)
VALUES ('BIN-TD01', 1, 'G1'), ('BIN-TD01', 2, 'G2');
