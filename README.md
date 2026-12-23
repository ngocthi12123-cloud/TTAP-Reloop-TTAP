# TTAP × ReLoop Battery

Đồ án môn **Phân tích và thiết kế hệ thống thông tin** (UEH). TTAP là ứng dụng đặt xe mô phỏng. **ReLoop Battery** là miniapp chạy bên trong TTAP: khách giao pin cũ cho tài xế ngay tại điểm đón, tài xế mang túi tới thùng thu gom, thùng cân và hệ thống cộng điểm cho khách, ghi thưởng cho tài xế.

> Kho này có hai phần: **bản web đang chạy** (triển khai trên Render) và **mã nguồn gốc TTAP 3.2.1** (bản chạy trên máy cá nhân). Xem mục *Cấu trúc kho* và *Khác biệt* bên dưới.

## Dùng thử bản đang chạy

| Vai trò | Đường dẫn |
|---|---|
| Trang chính | https://ttap-reloop-ttap.onrender.com/ |
| Khách hàng | https://ttap-reloop-ttap.onrender.com/khach |
| Tài xế | https://ttap-reloop-ttap.onrender.com/tai-xe |
| Quản trị TTAP | https://ttap-reloop-ttap.onrender.com/quan-tri-ttap (cần mã quản trị:Ttap@Admin#8K29mQ7x) |
| Quản trị ReLoop | https://ttap-reloop-ttap.onrender.com/quan-tri-reloop (cần mã quản trị: Ttap@Admin#8K29mQ7x) |

- Mở bằng trình duyệt trên điện thoại hoặc máy tính, không cần cài ứng dụng. Máy chủ dùng gói miễn phí nên lần mở đầu sau khi nghỉ có thể phải chờ khoảng một phút.
- **Đăng ký:** nhập số điện thoại, nhận mã OTP, rồi điền họ tên, email và mật khẩu. Bản thử nghiệm hiện mã OTP ngay trên màn hình, không gửi SMS. Hãy dùng số điện thoại và email thử.
- **Tài xế:** khai thông tin xe, tải ảnh minh họa cho căn cước công dân hai mặt và giấy phép lái xe, rồi chờ quản trị viên TTAP duyệt. Màn hình chờ tự cập nhật khi hồ sơ được duyệt. Muốn nhận pin, tài xế mở miniapp ReLoop: đăng ký, làm bài kiểm tra an toàn, chờ ReLoop duyệt, rồi gửi yêu cầu cấp túi tem và bật nhận pin.
- **Vị trí:** điểm đón mặc định là Him Lam Phú Đông. Bấm *Dùng vị trí hiện tại* để lấy GPS hoặc chọn điểm trên bản đồ.
- **Quét QR trên web:** có thể nhập mã in dưới tem hoặc chọn ảnh mã QR. Mã QR của 25 thùng nằm trong `TTAP-Web-25-thung/MA-QR/TTAP-25-ma-thung.pdf`.
- Thanh toán VietQR, OTP và thùng cân đều là mô phỏng. Không dùng thông tin cá nhân, giấy tờ thật hay chuyển tiền thật.

## Kiến trúc bản đang chạy

- Ứng dụng khách (TTAP) và tài xế (TTAP Driver): React Native + Expo, xuất bản thành ứng dụng web.
- Miniapp ReLoop và hai trang quản trị: React + Vite.
- Máy chủ: Node.js + Fastify, chạy trên Render.
- Cơ sở dữ liệu: PostgreSQL trên Neon, 55 bảng trong hai lược đồ `veo` (TTAP, 15 bảng) và `reloop` (40 bảng).
- 25 thùng thu gom tại TP.HCM, 24 vùng hỗ trợ gửi pin kèm chuyến.

## Cấu trúc kho

| Đường dẫn | Nội dung |
|---|---|
| `TTAP-Web-25-thung/Khoi-phuc-TTAP-Web/TAI-LEN-GITHUB/` | Gói bản web **đang chạy**: `ttap-web.tar.gz` (đã build sẵn), `package.json`, `package-lock.json`. Render theo dõi thư mục này, thay đổi ở đây sẽ làm Render deploy lại. |
| `TTAP-Web-25-thung/ma-nguon-ban-web/` | Mã máy chủ của bản web, giải nén từ gói trên để đọc: `start.mjs`, `src/`, `migrations/`. |
| `TTAP-Web-25-thung/MA-QR/` | Mã QR thùng để in hoặc chọn ảnh khi thử. |
| `TTAP/` | Mã nguồn gốc TTAP 3.2.1: API (`apps/api`), app khách, app tài xế, miniapp, hai web quản trị và bộ kiểm thử. Đây là bản chạy trên máy cá nhân. |
| `CAI-MOI.cmd`, `MO-TTAP.cmd`, `TAO-LOI-TAT.cmd`, `DOC-TRUOC.txt` | Cài và chạy bản máy cá nhân trên Windows (PostgreSQL + Expo Go). |

## Khác biệt giữa `TTAP/` và bản web đang chạy

Bản web dựng từ cùng mã nguồn 3.2.1 và có thêm:

1. Máy chủ web riêng: trang bắt đầu `/khach`, `/tai-xe` và cổng quản trị dùng mã quản trị (`ma-nguon-ban-web/src/gate.mjs`, `src/http.mjs`).
2. Đăng ký tài khoản trên web (bảng `veo.web_challenges`). Mã OTP để đăng nhập do quản trị viên TTAP cấp.
3. Không có tài khoản mẫu dùng chung, người dùng tự đăng ký. Dữ liệu minh họa 21 ngày được tạo khi khởi tạo cơ sở dữ liệu (`src/history.cjs`).
4. Giao diện chỉnh cho bản phát hành: không hỏi mã lớp, bỏ nút *Kiểm tra trạng thái duyệt* (màn hình chờ duyệt tự cập nhật mỗi 5 giây), bỏ viền focus của trình duyệt, khai báo trang tiếng Việt.

Các chỉnh sửa giao diện ở mục 4 được sửa trực tiếp trong gói đã build, nên chưa có trong `TTAP/apps`.

## Triển khai (dành cho người quản lý)

Render Web Service:

- Root Directory: `TTAP-Web-25-thung/Khoi-phuc-TTAP-Web/TAI-LEN-GITHUB`
- Build Command: `npm ci --omit=dev && npm run build`
- Start Command: `npm start`
- Biến môi trường: `DATABASE_URL` (chuỗi kết nối Neon, tắt Connection pooling), `CLASS_CODE` (từ 12 ký tự) và `ADMIN_CODE` (từ 16 ký tự, khác `CLASS_CODE`). Hai mã này dùng để sinh khóa bảo mật, người dùng không phải nhập `CLASS_CODE` nữa. **Không đưa các giá trị này lên GitHub.**

Muốn cập nhật bản web: thay `ttap-web.tar.gz` trong thư mục trên (giữ nguyên tên) rồi Commit, Render sẽ tự deploy.
