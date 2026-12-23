# Mã máy chủ của bản web

Các tệp trong thư mục này được giải nén từ `../Khoi-phuc-TTAP-Web/TAI-LEN-GITHUB/ttap-web.tar.gz`, đúng bản đang chạy trên Render, để đọc và chấm. Render **không** dùng thư mục này. Muốn cập nhật bản web phải thay tệp `.tar.gz`.

| Tệp | Vai trò |
|---|---|
| `start.mjs` | Kiểm tra biến môi trường, kết nối Neon, lần đầu tạo bảng và dữ liệu minh họa, sinh khóa bảo mật. |
| `src/gate.mjs` | Trang bắt đầu `/khach`, `/tai-xe` và trang nhập mã quản trị. |
| `src/http.mjs` | Máy chủ HTTP: phục vụ giao diện, kiểm tra quyền truy cập, chuyển yêu cầu tới API. |
| `src/service.mjs` | API TTAP và ReLoop, đóng gói từ mã API (`apps/api/src`) của bản web. |
| `src/history.cjs` | Tạo 21 ngày dữ liệu minh họa. |
| `migrations/` | Lược đồ cơ sở dữ liệu (55 bảng). |

Giao diện người dùng đã build nằm trong thư mục `public/` của gói `.tar.gz` và không được giải nén ở đây.
