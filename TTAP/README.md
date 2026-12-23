# TTAP 3.2.1 + ReLoop Battery

> **Lưu ý:** đây là mã nguồn bản chạy trên máy (Windows, PostgreSQL trên laptop, Expo Go). Bản web đang chạy trên Render có thêm phần máy chủ web và đăng ký tài khoản, xem [README ngoài cùng kho](../README.md).

Trên Windows, [xem hướng dẫn cài mới](../DOC-TRUOC.txt). Chạy `CAI-MOI.cmd` ở thư mục ngoài cùng một lần. Mở cả hai app bằng `MO-TTAP.cmd`. Dùng `TAO-LOI-TAT.cmd` nếu muốn có lối tắt riêng trên Desktop.

[Bài diễn tập và tài khoản](HUONG-DAN-CHAY.md) · [Ví và trả trước](VI-VA-QR.txt) · [Mã để in](docs/QR/ReLoop-QR.pdf)

Mã nguồn hoàn chỉnh của dự án **ReLoop Battery (EcoBattery)**: thu hồi pin cũ nhờ chuyến xe có sẵn.
Gồm nền tảng gọi xe **TTAP** (vai trò Grab, Be, Xanh SM trong đề tài) và **miniapp ReLoop** chạy bên trong app TTAP
và app TTAP Driver, cùng web quản trị cho ReLoop. Giao diện bám theo file Figma của nhóm (bảng màu xanh lá).

Phạm vi: **61 FR** của 6 giai đoạn (khai báo → nhận túi → thả thùng, cân → điểm, voucher → chi thưởng → quản trị)
và các **NFR** có thể kiểm chứng bằng mã (xem bảng cuối).

## Trình diễn QR với thùng hiện có

Xem [hướng dẫn diễn tập](DEMO-QR.md) và [bản in 5 mã thùng, 12 tem túi](docs/QR/ReLoop-QR.pdf). Mặc định dùng GPS thật. Tại lớp, chọn đúng thùng ở **Vị trí khi quét** rồi quét mã. Khi mở lại màn này, ứng dụng trở về GPS thật.

TTAP tự gửi lại lượt quét khi kết nối phục hồi, cho phép thử lại kiểm tra khu vực và ước tính, hiển thị đúng trạng thái giữ thưởng và kiểm tra độ sẵn sàng của thùng đã chọn. Chạy `npm run data:sample` trên cơ sở dữ liệu học tập V3 đã cập nhật để bổ sung tem túi và lịch sử chuyến.

## Cấu trúc

```
TTAP/
├── apps/
│   ├── api/        Máy chủ Node.js (Fastify) + PostgreSQL, gồm 2 dịch vụ tách bạch:
│   │               • TTAP (/veo, /partner/v1): OTP, đặt chuyến, ghép tài xế, thanh toán VietQR, ví tài xế, mã giảm, nền tảng miniapp
│   │               • ReLoop (/reloop/v1, /integration/v1, /bins/v1): lượt gửi, tem QR, quét, thùng thông minh, cân và đối soát,
│   │                 điểm, voucher, gian lận, khiếu nại, chi thưởng, quản trị, nhật ký, giám sát
│   ├── miniapp/    Miniapp ReLoop (React + Vite). Một mã nguồn, hai chế độ:
│   │               • khách (trong app TTAP): khai báo, theo dõi, điểm, voucher, chứng từ, khiếu nại, FAQ, quyền riêng tư
│   │               • tài xế (trong TTAP Driver): kiểm tra khai báo, quét tem, báo lỗi tem, thả pin vào thùng, sự cố, thu nhập
│   ├── customer/   App TTAP cho khách (Expo): đặt xe có bản đồ, chọn tiền mặt / chuyển khoản, mã giảm, màn VietQR, khung miniapp
│   ├── driver/     App TTAP Driver (Expo): 4 tab Trang chủ / Thu nhập / Ví / Tài khoản, đếm ngược theo hạn của máy chủ,
│   │               màn đón khách có bản đồ và biểu tượng ReLoop chấm đỏ, khung miniapp, camera quét QR / chụp ảnh
│   ├── veo-admin/  Web quản trị TTAP, duyệt hồ sơ đăng ký tài xế và cập nhật giấy tờ
│   └── admin/      Web quản trị ReLoop (React + Vite): đăng nhập 2 lớp, tổng quan, tài xế và lô tem, tem, lượt gửi,
│                   truy vết, thùng, cấu hình có phiên bản, voucher, gian lận, khiếu nại, chi thưởng, nhật ký, sẵn sàng
├── packages/qr-web/        Đọc QR bằng camera hoặc ảnh trên web cho miniapp và đơn vị thu gom
├── packages/miniapp-sdk/   SDK `veo.*` cho miniapp: getContext, login, getLocation, scanQR, takePhoto, storage, openNavigation, finish…
├── apps/api/scripts/       sim-bin (thùng giả lập), sim-customer, perf/load (NFR-01–03), backup/restore (NFR-05)
└── docs/API.md
```

TTAP và ReLoop chạy chung một tiến trình cho dễ chạy thử nhưng **không đọc CSDL của nhau**: hai bên gọi nhau qua API
tích hợp ký HMAC (NFR-13). Thùng thông minh cũng ký từng tin nhắn bằng khóa riêng của thiết bị.

## Chạy thử

Máy cần Node.js 24 LTS, PostgreSQL, cloudflared và kết nối Internet. Mở trang mã bằng `MO-TTAP.cmd` ở thư mục cha. Quét hai mã mới bằng Expo Go tương thích SDK 58. Không chạy các tác vụ máy chủ khác trong khi cửa sổ TTAP đang mở. Mã thùng và tem túi dùng trong ReLoop.

## Luồng chính

1. Khách đặt xe, bấm **Gửi pin cũ**, khai báo trong miniapp. TTAP chỉ ghép tài xế đủ điều kiện (đã duyệt, bật nhận pin, còn túi trống, chưa quá tải).
   Với VietQR, khách trả trước khi khởi hành, ngay sau khi có tài xế. Với tiền mặt, khách trả khi kết thúc chuyến.
2. Tài xế thấy đơn "Có pin". Đến điểm đón, biểu tượng ReLoop có chấm đỏ → miniapp mở thẳng màn **kiểm tra khai báo**:
   đúng thì quét tem túi, sai thì **báo cáo sai khai báo**. Chuyến chỉ bắt đầu được sau bước này.
3. Tài xế thả túi vào thùng gần lộ trình: quét mã thùng (kiểm tra GPS), quét túi → thùng mở đúng ngăn → cân → đối chiếu với khai báo.
   Khi cân khớp và đủ điều kiện, hệ thống cộng điểm khách và ghi thưởng tài xế. Nếu cân lệch nhiều hoặc có cảnh báo cần xem xét, điểm và thưởng có thể bị tạm giữ.
4. Khách đổi điểm lấy voucher (voucher giảm chuyến tự thành mã giảm trong app TTAP). Quản trị gom thưởng thành đợt và chi về ví TTAP Driver.

## Kiểm thử

- `npm test`: **109 bài** trên CSDL thật (`reloop_test`), gồm 6 kịch bản lỗi NFR-26, mỗi kịch bản chạy 3 lần cho kết quả giống nhau.
- `npm run perf`, `npm run load`: đo p95 và tỷ lệ lỗi theo NFR-01/02/03.
- Đã chạy thử giao diện bằng trình duyệt thật cho miniapp, TTAP web, TTAP Driver web và hai trang quản trị.

## Trạng thái NFR

| NFR | Cách đáp ứng trong mã | Kiểm chứng |
|---|---|---|
| 01, 02 Tốc độ | Truy vấn có chỉ mục, giao dịch ngắn | `npm run perf` (đạt trên máy dev; thêm `--rtt` để tính độ trễ 4G) |
| 03 Chịu tải | | `npm run load`: 100 người dùng, 10 rps, 0% lỗi kỹ thuật |
| 04 Sẵn sàng 99,5% | Tự kiểm tra 4 dịch vụ chính mỗi phút, tỷ lệ hiện trên web quản trị | bảng "Nhật ký & sẵn sàng" |
| 05 Sao lưu ≤ 15 phút | `npm run backup` mã hóa; khôi phục tự khóa sổ điểm tới khi đối soát | thủ công |
| 06, 22 Mất mạng | Hàng đợi mã hóa, mỗi mục một khóa; hướng dẫn sự cố xem được offline | kịch bản 1 |
| 07–12 Toàn vẹn | Khóa dòng, khóa duy nhất, mã yêu cầu chống lặp | kịch bản 2, 3, 5 |
| 13, 16 Bảo mật kết nối | HMAC cho đối tác và thùng; HTTPS + HSTS khi có chứng chỉ | kiểm thử chữ ký sai → 401 |
| 14 Thùng mất kết nối | "Chưa xác nhận" sau 5 giây, không tự gửi lại lệnh | kịch bản 4 |
| 15 Chi thưởng | Mất phản hồi → "Chờ đối soát", cấm gửi lại trước khi đối soát | kịch bản 6 |
| 17 Mã hóa lưu trữ | AES-256-GCM cho ảnh và bản sao lưu; SecureStore trên điện thoại | kiểm thử |
| 18, 61 Riêng tư | ReLoop chỉ nhận mã tài khoản; nhật ký lọc tọa độ, mật khẩu; tắt tính năng, yêu cầu xóa dữ liệu | kiểm thử |
| 19 Phiên quản trị | Mật khẩu + OTP, khóa sau 5 lần sai, phiên 8 giờ, thu hồi khi đăng xuất / đổi mật khẩu | kiểm thử |
| 24, 25 Truy vết, cấu hình | Truy vết từng lượt; cấu hình có phiên bản, lượt đang mở giữ phiên bản cũ | kiểm thử |
| 20, 21, 23 Khả dụng | Vùng bấm ≥ 44 px, nhãn cho trình đọc màn hình, thông báo lỗi tiếng Việt nói rõ cách xử lý | xem giao diện |

Ngoài phạm vi mã nguồn: hạ tầng triển khai thật (máy chủ, tên miền, chứng chỉ), cổng SMS OTP và email thật,
kết nối ngân hàng thật cho VietQR (đặt `VEO_BANK_BIN`, `VEO_BANK_ACCOUNT`, `BANK_WEBHOOK_SECRET`), và phần cứng thùng.
