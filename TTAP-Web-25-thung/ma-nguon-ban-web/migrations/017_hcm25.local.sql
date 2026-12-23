-- Bổ sung 19 điểm vào 6 điểm cũ. Giao dịch và lịch sử phiên bản do migrate.ts quản lý.
-- Nguồn vị trí đề xuất © OpenStreetMap contributors (ODbL), mật độ WorldPop 2025.
-- Không chỉnh sửa dữ liệu, trọng lượng, tem hay cấu hình của các thùng cũ.
CREATE TEMP TABLE hcm25_sites (id text PRIMARY KEY, label text, lat float8, lng float8, area text) ON COMMIT DROP;
INSERT INTO hcm25_sites VALUES
  ('BIN-HC07', 'Bưu điện Hòa Hưng, Cách Mạng Tháng Tám', 10.787271, 106.663856, 'Hòa Hưng'),
  ('BIN-HC08', 'Bưu điện Quận 11, Minh Phụng', 10.754453, 106.643315, 'Minh Phụng'),
  ('BIN-HC09', 'Chợ Phú Trung, Trịnh Đình Trọng', 10.774599, 106.64377, 'Phú Trung'),
  ('BIN-HC10', 'Vincom Plaza Ba Tháng Hai, 3 Tháng 2', 10.776384, 106.680669, 'Ba Tháng Hai'),
  ('BIN-HC11', 'Chợ Long Kiểng, Tôn Thất Thuyết', 10.753192, 106.705226, 'Tôn Thất Thuyết'),
  ('BIN-HC12', 'Chợ Gò Vấp, Nguyễn Văn Nghi', 10.823556, 106.687242, 'Gò Vấp'),
  ('BIN-HC13', 'Công viên Bàu Cát 3, Bàu Cát 3', 10.793537, 106.641264, 'Bàu Cát'),
  ('BIN-HC14', 'Bưu điện Dương Lân, Phạm Thế Hiển', 10.748183, 106.681385, 'Dương Lân'),
  ('BIN-HC15', 'Chợ Nhị Thiên Đường, Quốc lộ 50', 10.739549, 106.656384, 'Nhị Thiên Đường'),
  ('BIN-HC16', 'Công viên Hòa Bình, Đường số 3', 10.836225, 106.670367, 'Công viên Hòa Bình'),
  ('BIN-HC17', 'Chợ Thủ Đức B, Đoàn Công Hớn', 10.850355, 106.755558, 'Chợ Thủ Đức'),
  ('BIN-HC18', 'Công viên 158 Phan Anh, Tô Hiệu', 10.762416, 106.624909, 'Phan Anh'),
  ('BIN-HC19', 'Công viên Hoàng Văn Thụ, Phan Thúc Duyện', 10.801997, 106.664462, 'Hoàng Văn Thụ'),
  ('BIN-HC20', 'Chợ An Dương Vương, Đường số 33', 10.741946, 106.622234, 'An Dương Vương'),
  ('BIN-HC21', 'Chợ Sơn Kỳ, Tân Thắng', 10.805736, 106.622029, 'Sơn Kỳ'),
  ('BIN-HC22', 'Chợ Lạc Quang, Trường Chinh', 10.835376, 106.61966, 'Lạc Quang'),
  ('BIN-HC23', 'Trung tâm TDTT Quận 9, Lê Văn Việt', 10.845086, 106.787947, 'Lê Văn Việt'),
  ('BIN-HC24', 'Chợ Tân Mỹ, Đường Số 8', 10.736414, 106.719103, 'Tân Mỹ'),
  ('BIN-HC25', 'Nhà văn hóa Tân Thới Hiệp, Nguyễn Thị Đặng', 10.864986, 106.640825, 'Tân Thới Hiệp');

INSERT INTO reloop.bin (bin_id,qr_code,name,lat,lng,capacity_grams,device_secret)
SELECT id,id,label,lat,lng,30000,'dev-bin-secret-'||id FROM hcm25_sites;
INSERT INTO reloop.bin_compartment (bin_id,slot,bin_group)
SELECT id,slot,grp FROM hcm25_sites CROSS JOIN (VALUES (1,'G1'),(2,'G2')) AS slots(slot,grp);
INSERT INTO reloop.service_area (area_id,name,center_lat,center_lng,radius_km,active)
SELECT substr(id,5),area,lat,lng,2,true FROM hcm25_sites;
