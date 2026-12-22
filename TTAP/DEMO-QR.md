# Trình diễn ReLoop bằng mã QR

Dùng năm thùng có sẵn trong dự án. [Bản in A4](docs/QR/ReLoop-QR.pdf) có mã thùng ở trang 1 và tem túi của Hùng ở trang 2, của Mai ở trang 3. In ở tỷ lệ 100% và chừa viền trắng khi cắt. Có thể đưa từng ảnh [mã thùng](docs/QR/thung) hay [tem túi](docs/QR/tui) lên màn hình thứ hai để quét.

## Chuẩn bị

[Cài đặt trên Windows](../DOC-TRUOC.txt) · [Diễn tập với hai điện thoại](HUONG-DAN-CHAY.md)

- Mở **MO-TTAP.cmd** trong thư mục ngoài cùng sau khi cài. Chương trình mở sẵn thùng mô phỏng với mức cân 120 g, dùng 4 viên AA và 2 viên AAA. Nếu muốn, chạy `npm run check:ready` trong thư mục TTAP sau khi Hùng đã bật trực tuyến và nhận pin.
- **Quét bên trong ReLoop.** Trên điện thoại, cấp quyền camera cho ứng dụng TTAP. Trên web, dùng camera qua localhost hoặc HTTPS, hoặc bấm **Chọn ảnh QR** rồi chọn một ảnh PNG. Trình duyệt đọc ảnh ngay trên máy. QR của Expo Go chỉ để mở ứng dụng.

## Khi trình diễn ở lớp

Trong **Vị trí khi quét**, mặc định là **Dùng GPS hiện tại**. Máy chủ kiểm tra khoảng cách theo cấu hình, ban đầu là 50 m. Nếu ở lớp, chọn **BIN-BT03** rồi quét đúng mã `BIN-BT03`. Thử quét `BIN-DH01` trước để thấy ứng dụng chặn nhầm thùng.

Tùy chọn này chỉ thay tọa độ ở bước tìm và quét thùng. Vị trí đón khách, ghép xe và trạng thái các thùng vẫn theo dữ liệu ứng dụng. Mỗi lần mở lại màn quét, GPS thật là mặc định. Đặt `DEMO_BIN_LOCATION=0` trong `.env` và khởi động lại API để tắt tùy chọn này. Máy chủ cũng tắt tùy chọn khi `NODE_ENV=production`.

### Khách tự mang pin

1. Mở **ReLoop Battery** bằng tài khoản mẫu Minh Anh. Chấp nhận điều khoản lần đầu, chọn **Khai báo trước**.
2. Khai báo 4 pin AA và 2 pin AAA, xác nhận hai mục an toàn rồi **Lưu khai báo**. Nếu đã lưu, mở lượt đó từ danh sách.
3. Bấm **Tự mang đến thùng** → chọn **BIN-BT03** → **Đã đến thùng · Quét mã thùng**. Quét [BIN-BT03](docs/QR/thung/BIN-BT03.png).
4. Chờ thông báo mở ngăn, sau đó xem kết quả cân. Với 120 g và hạn mức còn đủ, khách nhận **240 điểm Eco**. Luồng này chỉ dùng mã thùng.

### Gửi pin theo chuyến xe

1. Đăng nhập tài xế Hùng, bật kết nối và nhận pin trước khi khách đặt xe. Khi diễn tập bằng hai app web, có thể chọn điểm đón **Hẻm 107 Đào Duy Từ** trên app khách. Chọn TTAP Bike, khai báo pin kèm chuyến rồi đặt xe. Xem [hướng dẫn ghép xe](HUONG-DAN-CHAY.md) nếu cần.
2. Hùng nhận chuyến. Nếu chọn chuyển khoản, khách xác nhận VietQR trước khi đi. Hùng bấm **Đã đến**, kiểm tra khai báo và quét tem trống của mình, ví dụ [TAG-0040](docs/QR/tui/TAG-0040.png). Bắt đầu và hoàn thành chuyến.
3. Vào **ReLoop → Thả pin vào thùng → Tìm thùng gần lộ trình**. Chọn **BIN-DH01**, quét [BIN-DH01](docs/QR/thung/BIN-DH01.png) để mở phiên. Bấm **Quét túi để mở ngăn**, quét lại chính tem `TAG-0040`.
4. Chờ kết quả cân rồi kết thúc phiên. Với 120 g pin thường và cấu hình mẫu, thưởng hiển thị là **1.200đ**. Quản trị thực hiện bước chi thưởng riêng. Số cân, điểm và giao dịch trong bản diễn tập đều là dữ liệu mô phỏng.

Mã thùng dùng lại được. Tem túi đã hoàn tất một lượt sẽ hết hiệu lực. Hùng có các tem trống ban đầu `TAG-0040`, `TAG-0041`, `TAG-0043`, `TAG-0045`, `TAG-0046`, `TAG-0047`. Tem `TAG-0090` đến `TAG-0095` thuộc Mai. Nếu hết túi, dùng quy trình yêu cầu cấp túi và in lô tem của tài xế.

## Chọn mã theo kịch bản

| Mã | Thùng mẫu | Trạng thái ban đầu |
|---|---|---|
| BIN-BT03 | Landmark 81, Bình Thạnh | Mở cả ngày, hai nhóm pin |
| BIN-DH01 | Hẻm 107 Đào Duy Từ, P. Diên Hồng | Mở cả ngày, hai nhóm pin |
| BIN-Q101 | 12 Lê Lợi, Quận 1 | Gần đầy, khoảng 92% |
| BIN-PN02 | Phan Xích Long, Phú Nhuận | 07:00–21:00, pin thường |
| BIN-BT07 | Hàng Xanh, Bình Thạnh | Đầy, dành để minh họa thu gom |

- **Thu gom** bằng tài khoản mẫu `thugom@reloop.local` trên trang quản trị ReLoop. Nhận lệnh ở Hàng Xanh → **Đã lấy pin** → quét [BIN-BT07](docs/QR/thung/BIN-BT07.png) → nhập khối lượng đã lấy → **Xác nhận đã thu gom**. Thùng đầy hoặc ngoài giờ sẽ không xuất hiện trong danh sách vị trí thùng đã chọn để thả pin.
- **In lại mã** tại **Quản trị ReLoop → Thùng thu gom → Mã QR → Tải PNG** hoặc **In mã thùng**. Nếu nhóm từng sửa nội dung QR, hãy in lại từ đây để khớp với dữ liệu hiện tại.
- **Chưa xác nhận mở ngăn** thường xảy ra khi tiến trình mô phỏng chưa chạy hoặc đang dùng chế độ mất kết nối. Kiểm tra khung **Thùng giả lập** và kết nối API trước khi quét lại.

## Khi bị gián đoạn

- **Khách** mở lại ReLoop, chọn lượt đang xử lý trong danh sách **Lượt gửi** rồi nhấn **Theo dõi lệnh**.
- **Tài xế** vào **ReLoop → Thả pin vào thùng → Túi đang chở**, chọn **Theo dõi lệnh** bên cạnh mã túi. Khi tài xế quét thành công một thùng khác, lệnh cũ chưa được thùng nhận sẽ bị hủy. Lệnh đã giao vẫn được theo dõi cho đến khi có kết quả.
- **Tắt nhầm trình mô phỏng** khi đã mở ngăn thì chạy lại `npm run sim:bin` với cùng chế độ cân. Nếu diễn tập 120 g, dùng `npm run sim:bin -- --grams 120`. Trình mô phỏng có thể nhận lại phần việc còn dở sau 10 giây kể từ lần nhận trước. Đã mở ngăn thì chỉ tiếp tục cân. Giữ ứng dụng kết nối API và chờ thêm vài giây để cập nhật kết quả.
- **Lưu ý khi cập nhật** · Chỉ lệnh do trình mô phỏng bản mới nhận mới có thể tiếp tục tự động. Bản cũ chưa đánh dấu lệnh mô phỏng. Hãy kết thúc các lượt đang cân trước khi nâng cấp. Lệnh đã giao cho thiết bị thật không được phát lại.
- **Thùng gần đầy** sẽ tính cả khối lượng khai báo của những người đang chờ cân. Nếu thùng báo không còn chỗ, hãy chờ lượt trước kết thúc hoặc chuyển sang thùng khác rồi quét QR tương ứng.
