# TTAP 3.2.1 · Diễn tập với Expo Go

## 1. Cài và mở hệ thống

Đọc [hướng dẫn cài mới](../DOC-TRUOC.txt). Sau khi cài, mở `MO-TTAP.cmd` bên ngoài thư mục TTAP. Đợi trang TTAP / ReLoop 3.2.1 báo **Sẵn sàng**. Quét hai mã mới mỗi lần mở.

## 2. Tài khoản mẫu

| Vai trò | Tài khoản | Mật khẩu |
|---|---|---|
| Khách Minh Anh | minhanh.veo@gmail.com | 123456 |
| Tài xế Hùng | hung.veo@gmail.com | 123456 |
| Quản trị TTAP | admin@veo.local | veo-admin |
| Quản trị ReLoop | admin@reloop.local | reloop-admin |

Tên đăng nhập được giữ để nhóm dễ sử dụng. Dữ liệu trong lần cài mới được tạo riêng. Nếu trang quản trị hỏi OTP, dùng mã hiển thị trong bước đăng nhập. Chỉ dùng dữ liệu mẫu và chia sẻ đường dẫn trong nhóm.

## 3. Ví và QR

[Hướng dẫn ví, phí và trả trước](VI-VA-QR.txt) · [Cách chọn thùng](DEMO-QR.md) · [Mã thùng và tem để in](docs/QR/ReLoop-QR.pdf)

Bộ mở đã chạy thùng mô phỏng với mức cân 120 g. Chọn 4 viên AA và 2 viên AAA cho lần diễn tập. Với chuyến có pin, tài xế cần kiểm tra khai báo và quét tem túi hoặc xử lý khai báo sai. Nếu thanh toán QR, hệ thống còn kiểm tra trạng thái trả trước khi bắt đầu.

## 4. Thử trọn một vòng pin cũ

**Đặt xe (app khách)**

1. Trước khi đặt, cho Hùng đăng nhập `0901000001` và **Bật kết nối** trên app tài xế. Khách đăng nhập `0912345678`. Điểm đón tự lấy theo GPS (bấm **Đổi** để chọn chỗ khác) → **Bạn muốn đi đâu?** →
   gõ địa chỉ bất kỳ, chọn **Chọn trên bản đồ** để kéo ghim, hoặc chạm **Nhà / Công ty** đã lưu.
2. Ở màn chọn xe: **Gửi pin cũ → Thêm** → đồng ý điều khoản → khai báo pin → **Lưu**.
3. Bấm ô **Tiền mặt** để đổi sang **Chuyển khoản · VietQR** nếu muốn thử, rồi **Đặt TTAP Bike**.

**Đón khách (app tài xế)**

4. Trên app tài xế của Hùng, khi đơn mới hiện lên, bấm **Nhận chuyến** trước khi hết hạn. Đồng hồ dùng thời gian còn lại của lời mời, mặc định tối đa 20 giây từ lúc máy chủ tạo đơn.
   Nếu đã chọn chuyển khoản, app khách tự mở mã ngay khi có tài xế. Trên bản mô phỏng, bấm **Xác nhận thanh toán** rồi **Xác nhận**. Có thể đổi sang tiền mặt khi chưa chuyển tiền.
5. Màn **Đi đón khách** có bản đồ, Chat / Gọi / Hỗ trợ → **Đã đến**.
   Bấm **Điều hướng** để dẫn đường ngay trong app: chọn tuyến (Nhanh nhất / Ngắn nhất), bản đồ xoay theo hướng xe,
   đọc hướng rẽ bằng giọng nói, đi lệch tuyến hơn 35 m thì tự tìm đường mới. Không có GPS (bản web) thì xe tự chạy mô phỏng,
   bấm **Đi lạc** để thử tìm đường mới.
6. Biểu tượng ReLoop có **chấm đỏ** → **Kiểm tra pin** → lần đầu TTAP Driver hỏi quyền cho miniapp → **Cho phép**.
7. Trong miniapp: tick đủ 4 mục → **Xác nhận đúng · Quét tem túi** → quét tem trống của Hùng, ví dụ [TAG-0040](docs/QR/tui/TAG-0040.png).
   Khai báo sai thì bấm **Báo cáo sai khai báo** thay vì quét.
8. Quay về chuyến. Nếu hiện **Chờ thanh toán**, kiểm tra app khách. Với chuyến chuyển khoản, sau khi nhận đủ tiền và xử lý khai báo pin, nhấn **Bắt đầu chuyến** → **Hoàn thành**. Ví nhận 80% cước gốc khi hoàn thành. Với tiền mặt, tài xế thu trực tiếp khi đến nơi. Mở tab **Ví** và chạm vào từng giao dịch để xem phí.

**Thả pin vào thùng (miniapp ReLoop trên app tài xế)**

9. Trang chủ tài xế → **ReLoop** → **Thả pin vào thùng** → **Tìm thùng gần lộ trình**.
10. Đứng gần thùng với GPS thật hoặc chọn **BIN-BT03** trong **Vị trí khi quét**. Bấm **Đã đến thùng · Quét mã thùng** → quét [BIN-BT03](docs/QR/thung/BIN-BT03.png) → **Quét túi để mở ngăn** → quét lại chính tem túi ở bước 7.
11. Khung **Thùng giả lập** nhận lệnh, mở ngăn, gửi số cân → miniapp hiện **Đã cân xong**, thưởng của tài xế, chứng từ bàn giao.
    Khách mở ReLoop sẽ thấy lượt gửi **Hoàn tất, đã cộng điểm**.

Trên web, dùng camera qua localhost hoặc HTTPS, hoặc chọn ảnh PNG chứa đúng một QR. Cả GPS thật và vị trí thùng đã chọn đều yêu cầu quét mã. Trong trang quản trị ReLoop, vào **Thùng thu gom → Mã QR** để tải ảnh hay in lại từng mã.

**Quản trị (web)**

12. http://localhost:5174 → đăng nhập 2 lớp → **Lượt gửi & sự cố** → bấm một lượt để xem **truy vết** từ khai báo tới chi thưởng.
13. **Chi thưởng** → **Tạo đợt chi** → **Gửi sang TTAP** → tab **Ví** của app tài xế thấy khoản "Thưởng ReLoop".

Thử thêm:

- Thùng mất kết nối (NFR-14): tắt khung **Thùng giả lập**, chạy `npm run sim:bin -- --silent` rồi thả túi: sau 5 giây miniapp báo **Chưa xác nhận** và không tự gửi lại lệnh.
- Cân lệch phải xem xét: `npm run sim:bin -- --grams 30` → điểm và thưởng bị **tạm giữ**, quản trị duyệt ở **Lượt gửi & sự cố**.
- Mất mạng khi quét túi: tắt API rồi quét trong miniapp → lượt quét được lưu mã hóa, tự gửi khi API chạy lại.
- Tài xế mới tham gia ReLoop: đăng nhập `0901000003` → ReLoop → **Đăng ký tham gia** → bài kiểm tra 10 câu (đáp án đúng lần lượt là
  phương án 2, 2, 1, 2, 1, 3, 2, 1, 3, 3) → web quản trị ReLoop **Tài xế ReLoop & lô tem** → **Xem bài & duyệt** (xem mục 4c, số 9).
- Không có người cầm app khách: chạy tác vụ **"6. Khách giả lập đặt xe kèm pin"** (`npm run sim:customer`), app tài xế sẽ nhận đơn.

## 4a. Tài xế yêu cầu cấp túi tem

1. App tài xế → **ReLoop** (miniapp). Còn ít hơn 3 túi trống thì trang chủ hiện nhắc **Yêu cầu túi**; hoặc bấm ô **Yêu cầu túi**,
   hoặc vào **Túi tem → Yêu cầu cấp thêm túi**.
2. Chọn số túi (5 / 10 / 20), chọn điểm lấy trên bản đồ (xếp theo khoảng cách: **Điểm cấp túi Diên Hồng** ở hẻm 107 Đào Duy Từ,
   **Quận 1** ở 12 Lê Lợi, **Kho Bình Thạnh**), ghi chú nếu cần → **Gửi yêu cầu**.
3. Web quản trị → **Tài xế & lô tem** → khu **Yêu cầu cấp túi** → **Duyệt & cấp lô** (chỉnh được số túi và hạn đến lấy)
   → hệ thống tạo lô tem và mở màn **In tem**. Không duyệt thì **Từ chối** kèm lý do.
4. Tài xế được báo "Túi tem đã sẵn sàng". Trong miniapp thấy bản đồ tới điểm cấp → **Chỉ đường tới điểm cấp** mở dẫn đường ngay trong
   TTAP Driver.
5. Nhận túi tại điểm cấp → **Đã nhận túi · Quét kích hoạt** → quét tem túi đầu tiên là yêu cầu chuyển **Đã nhận túi**.
   Nhân viên điểm cấp cũng có thể bấm **Đã giao túi** trên web quản trị.

## 4b. Thử luật ghép tài xế ở thùng hẻm 107 Đào Duy Từ (P. Diên Hồng, Q.10)

Dữ liệu mẫu có thùng **BIN-DH01** trong hẻm 107 Đào Duy Từ (gần UBND phường cũ, ĐH Kinh tế cơ sở B) và khu vực
**Diên Hồng (Quận 10)** bán kính 3 km, nên đặt xe ở đây sẽ hiện nút **Gửi pin cũ**. Nếu dùng dữ liệu cũ, kiểm tra thùng ở trang **Thùng thu gom** trước khi thử.

Luật ghép khi chuyến **có gửi pin**:

| Thứ tự | Ai được mời | Pin |
|---|---|---|
| Ưu tiên 1 | Tài xế đã tham gia ReLoop **và** đang bật "Nhận pin trong ca này" (còn túi, chứng nhận còn hạn, chưa quá tải) trong vòng **2 km**, chưa có thì nới ra **3 km**. Chọn người gần nhất trong vòng đó | Đi cùng chuyến |
| Ưu tiên 2 | Không ai như trên (hoặc họ từ chối đơn) → tài xế **gần nhất** còn lại trong 5 km. Lệch nhau dưới 100 m coi như ngang nhau → chọn **ngẫu nhiên** | Lượt gửi chuyển **"Chờ ghép"**, tự gửi kèm lần đặt xe sau |

Chuyến **không** gửi pin thì luôn mời tài xế gần nhất. Tài xế tham gia ReLoop nhưng ở xa hơn 3 km vẫn được xét ở ưu tiên 2;
nếu người được chọn vẫn nhận được pin thì pin đi cùng luôn.

Thử với 3 tài xế (khi ghép xe trên web, mỗi tài xế đứng ở vị trí mẫu trong bảng tài khoản phía trên;
trên điện thoại thì lấy GPS thật):

1. Mở 3 cửa sổ app tài xế (cửa sổ ẩn danh cho Mai và Phúc), đăng nhập 3 số, bấm **Bật kết nối** cả ba.
   Trang chủ có thanh **Nhận pin trong ca này**: Hùng đang bật, Mai đang tắt, Phúc thấy "Chưa tham gia".
2. App khách: điểm đón **Hẻm 107 Đào Duy Từ** (gõ "Đào Duy Từ" ở ô điểm đón), khai báo pin, đặt xe → **Hùng** nhận đơn có pin
   dù Phúc, Mai gần hơn.
3. Hủy chuyến. Hùng gạt tắt **Nhận pin trong ca này** (như khi túi đã đầy) → khách đặt lại → **Phúc** nhận đơn. Màn chuyến của khách
   hiện khung cam **"Tài xế hiện tại không nhận thu gom pin"**, thông báo bấm vào mở màn **Thông báo** trong ReLoop với 3 lựa chọn:
   Ghép ở chuyến xe kế tiếp / Tự mang đến thùng gần nhất / Hủy lượt gửi.
4. Hùng gạt bật lại. Khách đặt chuyến mới: màn chọn xe có thẻ **Pin chờ ghép** đã bật sẵn → đặt → Hùng nhận đơn kèm pin.
5. Đang đón khách mà hết túi: trong miniapp **Kiểm tra pin** bấm **Tôi đã hết túi** hoặc **Túi thu gom đã đầy** → lượt gửi về "Chờ ghép",
   khách được báo, công tắc nhận pin của tài xế tự tắt.

Đổi bán kính bằng biến trong `.env`: `BATTERY_RADIUS_KM=2,3`, `DISPATCH_RADIUS_KM=5`, `DISPATCH_TIE_M=100`.

## 4c. Các nâng cấp mới (thử từng mục)

**1. Đơn không ai nhận tự chuyển, tìm quá lâu thì báo khách**
- Tài xế không bấm gì trong **20 giây**: máy chủ tự hủy lời mời và mời người kế tiếp (kể cả khi app tài xế đã tắt).
- Tìm quá **3 phút** mà không ai nhận: chuyến báo **Không tìm thấy tài xế**, khai báo pin (nếu có) về **Chờ ghép** để gửi kèm lần sau.
- App tài xế khi **trực tuyến giữ màn hình luôn sáng** (dòng "Giữ app mở để nhận đơn"). Expo Go không nhận đơn khi app chạy nền
  hoặc tắt màn hình, nên khi thử hãy để app mở. Mở lại app (mở khóa máy, chuyển từ app khác về) thì app tự tải lại đơn và chuyến.
- Đổi thời gian trong `.env`: `OFFER_TTL_S=20`, `SEARCH_TIMEOUT_S=180`.

**2. Quên mật khẩu, đổi mật khẩu, sửa hồ sơ** (cả app khách và app tài xế)
- Màn đăng nhập → **Quên mật khẩu?** → số điện thoại → mã `123456` → mật khẩu mới → vào thẳng app.
- Tab **Tài khoản** → khung **Thông tin tài khoản**: sửa họ tên, Gmail; **Đổi mật khẩu** (phải nhập mật khẩu hiện tại).
  Tài xế đổi xe thì liên hệ hỗ trợ (cần duyệt lại giấy tờ).

**3. Ảnh giấy tờ thật khi đăng ký tài xế**
- Bước cuối đăng ký: chạm từng ô **CCCD mặt trước / mặt sau / GPLX** (bắt buộc), **Cà-vẹt / Ảnh chân dung** (nên có) → chụp ảnh hoặc
  chọn từ thư viện. Đủ 3 ảnh bắt buộc mới bấm được **Nộp hồ sơ**. Ảnh được nén rồi lưu **mã hóa** trên máy chủ.
- Màn **Hồ sơ đang được duyệt** hiện các ảnh đã gửi, chạm để chụp lại.
- **Web quản trị TTAP** (http://localhost:5175) → **Hồ sơ tài xế** → **Xem & duyệt** → thấy ảnh thật, bấm vào ảnh để phóng to.

**4. Hỏi "Túi thu gom còn chỗ không?" khi nhận đơn kèm pin**
- Khi đơn có pin mà tài xế chỉ còn **≤ 1 túi trống** hoặc xe đã chở **≥ 80%** tải, bấm **Nhận chuyến** sẽ hỏi lại:
  **Còn chỗ · nhận chuyến kèm pin** hoặc **Túi đầy · nhận chuyến, không nhận pin**.
- Chọn túi đầy: vẫn nhận chuyến, pin của khách về **Chờ ghép** (khách được báo), công tắc **Nhận pin trong ca này** tự tắt.
- Thử nhanh: web quản trị → **Tem QR** → **Vô hiệu** bớt các tem "Trống" của tài xế Hùng cho còn 1 túi, rồi cho khách đặt xe kèm pin.

**5. Nhắn tin và gọi trong chuyến**
- Từ lúc tài xế nhận đơn tới khi kết thúc chuyến: app khách có nút **Nhắn tin** (chấm số tin chưa đọc) và **Gọi** trên màn chuyến;
  app tài xế có **Chat** và **Gọi**. Có sẵn câu nhắn nhanh ("Mình đang ra", "Tôi đã đến điểm đón"…).
- Tin nhắn tự cập nhật mỗi 3 giây. Chuyến kết thúc thì khóa nhắn tin. **Gọi** mở trình gọi điện của máy (bản web trên máy tính không gọi được).

**6. Thùng gần đầy → lệnh cho đơn vị thu gom**
- Thùng cân xong mà đầy từ **80%** (đổi ở **Cấu hình**) thì hệ thống **tự tạo lệnh thu gom** gửi đơn vị phụ trách. Dữ liệu mẫu đã có
  lệnh `TG-0001` cho thùng Hàng Xanh (đầy 100%).
- Web quản trị → **Thùng thu gom**: thùng chưa có lệnh có nút **Báo thu gom** (chọn đơn vị, ghi chú) → bảng **Lệnh thu gom** bên dưới
  theo dõi: Đã báo → Đơn vị đã nhận lệnh → Đã thu gom (hủy được khi còn mở).
- Đăng nhập web quản trị bằng `thugom@reloop.local` / `thugom-demo` (mở cửa sổ ẩn danh, hoặc mở trên điện thoại qua chế độ 4G):
  chỉ thấy **Lệnh thu gom**, có bản đồ các thùng cần lấy và nút **Chỉ đường**. **Nhận lệnh** → tới nơi bấm **Đã lấy pin** →
  bấm **Quét mã thùng** và quét đúng QR của lệnh bằng camera hoặc ảnh PNG → nhập số kg →
  **Xác nhận đã thu gom**. Sai mã thùng sẽ bị chặn. Xác nhận xong thùng về **0%** và hiện lại cho tài xế.
- Quản trị bấm **Đã dọn** như trước thì lệnh đang mở cũng tự đóng.

**7. Khách tự mang pin đến thùng, vẫn được cộng điểm**
- Lượt gửi **Chờ ghép** (màn Thông báo) → **Tự mang đến thùng gần nhất**; hoặc lượt **Đã lưu** → mở lượt → **Tự mang đến thùng**.
- Màn **Tự mang đến thùng**: danh sách thùng gần nhất, **Chỉ đường** → tới nơi bấm **Đã đến thùng · Quét mã thùng** (phải đứng cách thùng
  dưới 50 m) → thùng mở ngăn → bỏ pin, đóng nắp → thùng cân → **+… điểm Eco** theo số cân mà thùng gửi về (lượt này không có thưởng tài xế).
  Cân lệch nhiều so với khai báo thì điểm bị tạm giữ chờ xem xét như lượt thường. Có chứng từ "Khách tự bỏ vào thùng".
- Trên máy tính, mở [miniapp khách](http://localhost:5173/?phone=0912000002). Tại **Vị trí khi quét**, chọn **BIN-BT03** rồi quét [BIN-BT03](docs/QR/thung/BIN-BT03.png). Giữ khung **Thùng giả lập** đang chạy. Tùy chọn vị trí ở thanh trên cùng của miniapp độc lập chỉ dùng để xem trước các gợi ý.

**8. Web quản trị TTAP riêng (duyệt tài xế đăng ký làm tài xế TTAP)**
- Hai bên duyệt hai việc khác nhau:
  | Ai duyệt | Duyệt gì | Ở đâu |
  |---|---|---|
  | **TTAP** (nhân viên vận hành) | Hồ sơ **đăng ký làm tài xế**: CCCD, GPLX, xe, ảnh giấy tờ → cho lên ca | http://localhost:5175 · `admin@veo.local` / `veo-admin` |
  | **ReLoop** | Tài xế **tham gia chương trình thu gom pin**: bài kiểm tra an toàn → cho nhận pin | http://localhost:5174 · `admin@reloop.local` / `reloop-admin` |
- ReLoop không còn xem được CCCD, GPLX, ảnh của tài xế TTAP (chỉ thấy mã tài xế `TX-…`).
- Web quản trị TTAP có **Tổng quan** (hồ sơ chờ duyệt, tài xế đang hoạt động / trực tuyến, chuyến hôm nay), **Hồ sơ tài xế**
  (Chờ duyệt / Giấy tờ cập nhật / Đã duyệt / Từ chối) và **Giấy tờ cập nhật**. Thiếu ảnh CCCD hai mặt hoặc GPLX thì nút Duyệt bị khóa.
  Sai mật khẩu 5 lần khóa 15 phút.

**9. Bài kiểm tra an toàn ReLoop 10 câu, đúng từ 8/10 mới được duyệt**
- Tài xế: miniapp ReLoop → **Đăng ký tham gia** → chọn xe, khu vực → làm **10 câu** → **Nộp bài**. Đủ hay thiếu điểm, bài đều gửi ReLoop;
  màn kết quả hiện số câu đúng và mức cần đạt.
- Web quản trị ReLoop → **Tài xế ReLoop & lô tem** → cột **Bài kiểm tra** hiện `9/10 · Đạt` hoặc `6/10 · Chưa đạt` → **Xem bài & duyệt**:
  thấy từng câu tài xế chọn gì, đúng / sai, đáp án đúng.
  - Đúng **từ 8/10**: bấm **Duyệt · cho tham gia** → tài xế được báo, yêu cầu cấp túi tem rồi bật nhận pin.
  - **Dưới 8/10**: nút Duyệt bị khóa, ô lý do điền sẵn → **Từ chối · cho làm lại**.
- Tài xế bị từ chối thấy lý do và các câu sai → **Đọc hướng dẫn an toàn** → **Làm lại bài kiểm tra**. Chưa được duyệt thì miniapp chỉ hiện
  hướng dẫn an toàn, ẩn túi tem / thưởng / thả pin.
- Đổi mức đạt ở web quản trị ReLoop → **Cấu hình** → "Điểm đạt bài kiểm tra (trên 10 câu)".

**10. Tài xế đổi ảnh đại diện và cập nhật giấy tờ**
- App tài xế → tab **Tài khoản** → **chạm vào ảnh tròn** → chụp hoặc chọn ảnh (cắt vuông). Ảnh này là ảnh chân dung trong hồ sơ, hiện ở
  trang chủ và tab Tài khoản.
- Khung **Giấy tờ đã nộp**: chạm từng ô để chụp lại CCCD, GPLX, cà-vẹt khi hết hạn hoặc mờ. Tài xế vẫn chạy bình thường.
- Web quản trị TTAP → **Giấy tờ cập nhật** hiện tài xế vừa đổi ảnh (viền cam ở ảnh mới) → xem xong bấm **Đã xem giấy tờ cập nhật**.

## 5. Sau khi diễn tập

Kết thúc lượt cân rồi nhập Q và nhấn Enter trong cửa sổ TTAP. Để chạy lần sau, chỉ mở `MO-TTAP.cmd`. Để xem tình trạng trước buổi báo cáo, có thể mở riêng Terminal tại thư mục TTAP đang chứa package.json và chạy `npm run check:ready` sau khi chương trình đã sẵn sàng.
