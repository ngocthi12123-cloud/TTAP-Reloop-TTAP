# Danh sách API

Tự sinh từ mã nguồn (`apps/api/src`). Chi tiết dữ liệu vào/ra xem trong từng tệp route; FR tương ứng ghi trong chú thích ngay trên mỗi route.

## `reloop/customer.routes.ts`

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| POST | `/reloop/v1/auth/link` | FR-01: Liên kết tài khoản TTAP, không tạo tài khoản mới |
| GET | `/reloop/v1/terms` | FR-02: Điều khoản và chính sách dữ liệu |
| POST | `/reloop/v1/me/consent` |  |
| GET | `/reloop/v1/me` |  |
| GET | `/reloop/v1/points/history` | FR-43: lịch sử điểm |
| GET | `/reloop/v1/vouchers` | FR-44: kho voucher và đổi điểm |
| POST | `/reloop/v1/vouchers/:id/redeem` |  |
| GET | `/reloop/v1/my-vouchers` |  |
| POST | `/reloop/v1/complaints` | FR-57: khiếu nại gắn với một lượt gửi |
| GET | `/reloop/v1/complaints` |  |
| GET | `/reloop/v1/submissions/:id/document` | FR-38: chứng từ bàn giao của lượt gửi |
| GET | `/reloop/v1/faq` | FR-59 |
| GET | `/reloop/v1/me/privacy` | FR-61, NFR-18: tắt tính năng và yêu cầu xóa dữ liệu |
| POST | `/reloop/v1/me/disable` |  |
| POST | `/reloop/v1/me/data-deletion` |  |
| GET | `/reloop/v1/battery-types` | FR-03, 06: Danh mục loại pin |
| POST | `/reloop/v1/estimate` | FR-07, 08, 10: Ước tính và kiểm tra trước khi tạo |
| POST | `/reloop/v1/submissions` | FR-09, 11: Tạo lượt gửi |
| GET | `/reloop/v1/submissions` |  |
| GET | `/reloop/v1/submissions/:id` | Chỉ chủ sở hữu được xem (NFR-16) |
| PATCH | `/reloop/v1/submissions/:id` | FR-12: Sửa trước khi tài xế quét túi |
| POST | `/reloop/v1/submissions/:id/cancel` | FR-12: Hủy trước khi tài xế quét túi |
| POST | `/reloop/v1/submissions/:id/hold-choice` | Lượt "Chờ ghép": `next_trip` giữ để tự gắn chuyến sau, `self_drop` tự mang đến thùng (về "Đã lưu") |
| GET | `/reloop/v1/bins/demo-locations` | Khách hoặc tài xế đã đăng nhập. Trả `{ bins: [{ binId, name, lat, lng }] }` cho thùng mẫu đang mở và còn chỗ. Danh sách trống khi `DEMO_BIN_LOCATION=0` hoặc ở production |
| GET | `/reloop/v1/bins/nearby?lat&lng` | 3 thùng gần khách nhất (lựa chọn "Tự mang đến thùng gần nhất") |

## `reloop/driver.routes.ts`

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| POST | `/reloop/v1/driver/enrollment` | FR-14: Đăng ký tham gia |
| GET | `/reloop/v1/driver/areas` | Khu vực đang hoạt động để tài xế chọn khi đăng ký |
| GET | `/reloop/v1/driver/safety-quiz` |  |
| POST | `/reloop/v1/driver/safety-quiz` | FR-15: Nộp bài kiểm tra, đạt thì chuyển quản trị viên duyệt |
| GET | `/reloop/v1/driver/eligibility` | FR-20, 22: Trạng thái và điều kiện nhận pin |
| PATCH | `/reloop/v1/driver/availability` |  |
| GET | `/reloop/v1/driver/tags` | FR-18, 19: Túi tem QR |
| POST | `/reloop/v1/driver/tags/activate` |  |
| POST | `/reloop/v1/driver/tags/:qrCode/report` |  |
| GET | `/reloop/v1/driver/submissions` | Lượt gửi được phân công cho tài xế (để app lưu sẵn khi mất mạng) |
| GET | `/reloop/v1/driver/submissions/:id` |  |
| POST | `/reloop/v1/driver/scans` | FR-24, 25: Quét túi nhận pin |
| POST | `/reloop/v1/driver/scans/sync` | FR-28, NFR-06: Đồng bộ các lượt quét lưu khi mất mạng |
| POST | `/reloop/v1/driver/submissions/:id/verify` | Figma R1: tài xế đối chiếu, xác nhận khai báo của khách đúng |
| POST | `/reloop/v1/driver/submissions/:id/reject` | FR-26 + Figma R2: báo cáo sai khai báo, không nhận pin |
| GET | `/reloop/v1/driver/issue-points?lat&lng` | Điểm cấp túi, xếp theo khoảng cách |
| GET / POST | `/reloop/v1/driver/bag-requests` | Yêu cầu cấp túi của tài xế: xem / gửi (số túi, điểm lấy, ghi chú) |
| POST | `/reloop/v1/driver/bag-requests/:id/cancel` | Hủy khi còn chờ duyệt |
| POST | `/reloop/v1/driver/submissions/:id/release` | Tài xế hết túi / túi đầy: lượt gửi về "Chờ ghép", tự tắt nhận pin trong ca |
| GET | `/reloop/v1/driver/incident-guides` | FR-29: Sự cố pin |
| POST | `/reloop/v1/driver/incidents` |  |
| GET | `/reloop/v1/driver/home` | Figma R0: trang chủ miniapp tài xế |
| GET | `/reloop/v1/driver/carrying` | GĐ3: thả pin vào thùng |
| GET | `/reloop/v1/driver/bins/suggest` |  |
| POST | `/reloop/v1/driver/deposit-sessions` | `{ binQr, lat, lng, demoBinId? }`. Khi có `demoBinId`, QR phải khớp thùng đã chọn. Máy chủ vẫn kiểm tra khoảng cách |
| POST | `/reloop/v1/driver/deposit-sessions/:id/bags` |  |
| POST | `/reloop/v1/driver/deposit-sessions/:id/close` | Hủy các lệnh chưa giao và trả về `abandonedCommands`, `waitingWeight`, số túi đã cân `weighedCount` và tổng thưởng `rewardVnd` |
| GET | `/reloop/v1/driver/commands/:code` |  |
| GET | `/reloop/v1/driver/documents` | FR-38: chứng từ bàn giao |
| GET | `/reloop/v1/driver/documents/:code` |  |
| GET | `/reloop/v1/driver/earnings` | FR-43: thu nhập ReLoop theo ngày / tuần / tháng |
| POST | `/reloop/v1/driver/complaints` | FR-57: tài xế khiếu nại kết quả cân |
| GET | `/reloop/v1/driver/complaints` |  |

## `reloop/admin.routes.ts`

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| POST | `/reloop/v1/admin/admin/login` | ===================================================================== |
| POST | `/reloop/v1/admin/admin/login/verify` |  |
| POST | `/reloop/v1/admin/admin/logout` |  |
| GET | `/reloop/v1/admin/admin/me` |  |
| POST | `/reloop/v1/admin/admin/password/forgot` |  |
| POST | `/reloop/v1/admin/admin/password/reset` |  |
| GET | `/reloop/v1/admin/admin/dashboard` | ===================================================================== |
| GET | `/reloop/v1/admin/admin/drivers` | ===================================================================== |
| POST | `/reloop/v1/admin/admin/drivers/:driverId/review` |  |
| POST | `/reloop/v1/admin/admin/tag-batches` | ===================================================================== |
| GET | `/reloop/v1/admin/admin/tag-batches` |  |
| GET | `/reloop/v1/admin/admin/tag-batches/:code/print` |  |
| GET | `/reloop/v1/admin/admin/tags` |  |
| GET | `/reloop/v1/admin/admin/tags/:qr/photo` |  |
| POST | `/reloop/v1/admin/admin/tags/:qr/disable` |  |
| POST | `/reloop/v1/admin/admin/tags/:qr/review` | Figma A12: tài xế báo lỗi tem → mở khóa hoặc vô hiệu |
| GET | `/reloop/v1/admin/admin/submissions` | ===================================================================== |
| GET | `/reloop/v1/admin/admin/submissions/:code/trace` | NFR-24: truy vết một lượt gửi, mỗi sự kiện có thời điểm, người/thiết bị và kết quả |
| POST | `/reloop/v1/admin/admin/holds/:submissionId/resolve` | Duyệt khoản tạm giữ do lệch cân (FR-41) |
| GET | `/reloop/v1/admin/admin/incidents` |  |
| GET | `/reloop/v1/admin/admin/incidents/:id/photo` |  |
| POST | `/reloop/v1/admin/admin/incidents/:id/resolve` |  |
| GET | `/reloop/v1/admin/admin/bins` |  |
| POST | `/reloop/v1/admin/admin/bins` |  |
| PATCH | `/reloop/v1/admin/admin/bins/:id` |  |
| POST | `/reloop/v1/admin/admin/bins/:id/remove` |  |
| POST | `/reloop/v1/admin/admin/bins/:id/cleanings` | FR-50: xác nhận đã dọn, đặt lại mức đầy 0% |
| GET | `/reloop/v1/admin/admin/config` |  |
| PUT | `/reloop/v1/admin/admin/config` |  |
| PUT | `/reloop/v1/admin/admin/battery-types/:id` |  |
| PUT | `/reloop/v1/admin/admin/point-rule` |  |
| GET | `/reloop/v1/admin/admin/vouchers` | ===================================================================== |
| POST | `/reloop/v1/admin/admin/vouchers` |  |
| POST | `/reloop/v1/admin/admin/vouchers/:id/close` |  |
| GET | `/reloop/v1/admin/admin/fraud-alerts` |  |
| POST | `/reloop/v1/admin/admin/fraud-alerts/:id/resolve` |  |
| GET | `/reloop/v1/admin/admin/complaints` | ===================================================================== |
| POST | `/reloop/v1/admin/admin/complaints/:id/resolve` |  |
| GET | `/reloop/v1/admin/admin/payouts` | ===================================================================== |
| POST | `/reloop/v1/admin/admin/payouts` |  |
| POST | `/reloop/v1/admin/admin/payouts/:id/send` |  |
| POST | `/reloop/v1/admin/admin/payouts/:id/reconcile` |  |
| GET | `/reloop/v1/admin/admin/audit` |  |
| GET | `/reloop/v1/admin/admin/audit.csv` |  |
| GET | `/reloop/v1/admin/admin/health` | ===================================================================== |
| GET | `/reloop/v1/admin/admin/data-requests` | ===================================================================== |
| POST | `/reloop/v1/admin/admin/data-requests/:id/process` |  |
| POST | `/reloop/v1/admin/admin/maintenance/reconcile` | ===================================================================== |
| POST | `/reloop/v1/admin/admin/customers/:customerId/lock` | FR-56 (một phần), NFR-19: khóa quyền ReLoop của khách |

## `reloop/integration.routes.ts`

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| GET | `/integration/v1/areas/check` | FR-04: khu vực có hỗ trợ để hiện nút "Gửi pin cũ" |
| POST | `/integration/v1/trips/battery-booked` | FR-21: sự kiện "chuyến có gửi pin" |
| POST | `/integration/v1/trips/eligible-drivers` | FR-22: lọc tài xế đủ điều kiện nhận pin |
| POST | `/integration/v1/trips/driver-assigned` |  |
| POST | `/integration/v1/trips/no-eligible-driver` | FR-13: tài xế chuyến này không nhận pin (kèm `reason`) → lượt gửi "Chờ ghép", báo khách |
| GET | `/integration/v1/customers/:externalCustomerId/held-submission` | Lượt "Chờ ghép" của khách để TTAP tự gắn khi đặt chuyến mới |
| GET / PATCH | `/integration/v1/drivers/:externalDriverId/shift` | Trạng thái và công tắc "Nhận pin trong ca này" cho app TTAP Driver |
| POST | `/integration/v1/trips/cancelled` |  |
| GET | `/integration/v1/trips/:externalTripId/battery` | FR-23: thông tin hiện trên đơn của tài xế ("Có pin") |
| POST | `/integration/v1/vouchers/usage` | FR-54: TTAP báo mã giảm chuyến đổi từ điểm ReLoop đã được dùng |

## `reloop/bin.routes.ts`

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| POST | `/bins/v1/heartbeat` |  |
| POST | `/bins/v1/commands/pull` | FR-34. Thiết bị lấy lệnh chưa giao. Riêng trình mô phỏng gửi `{ "simulator": true }` trong bản phát triển để nhận lại công việc mô phỏng quá 10 giây. Khi `resumeStatus` là `opened` chỉ tiếp tục cân. Yêu cầu mô phỏng bị từ chối ở production |
| POST | `/bins/v1/commands/:code/ack` | NFR-14: thùng xác nhận đã mở (hoặc không mở được) ngăn theo mã lệnh |
| POST | `/bins/v1/weights` | FR-35: kết quả cân theo từng túi |

## `veo/customer.routes.ts`

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| GET | `/veo/places` |  |
| POST | `/veo/fare-estimate` |  |
| GET | `/veo/reloop/availability` | FR-04: hỏi ReLoop khu vực đón có hỗ trợ "Gửi pin cũ" |
| POST | `/veo/trips` | Đặt chuyến (có thể kèm lượt gửi pin; tự gắn lượt "Chờ ghép" trừ khi `skipHeldBattery`). Ghép tài xế: ưu tiên 1 tài xế ReLoop bật nhận pin trong 2–3 km, ưu tiên 2 tài xế gần nhất (ngang nhau thì ngẫu nhiên) |
| GET | `/veo/reloop/held` | Lượt pin "Chờ ghép" của khách (màn đặt xe, trang chủ) |
| GET | `/veo/trips/current` |  |
| GET | `/veo/trips` |  |
| GET | `/veo/trips/:id` |  |
| POST | `/veo/trips/:id/cancel` |  |
| GET | `/veo/notifications` | Thông báo (bao gồm thông báo do ReLoop gửi qua TTAP) |
| GET | `/veo/miniapps` | Nền tảng miniapp |
| POST | `/veo/miniapps/:appId/grants` | Người dùng bấm "Cho phép" trên bảng hỏi quyền của TTAP |
| DELETE | `/veo/miniapps/:appId/grants` | Thu hồi quyền (người dùng tắt tính năng trong Tài khoản) |
| POST | `/veo/miniapps/:appId/link-token` | SDK veo.login(): cấp link token ngắn hạn cho miniapp (FR-01) |

## `veo/driver.routes.ts`

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| PATCH | `/veo/driver/status` |  |
| GET / PATCH | `/veo/driver/reloop-shift` | Thanh "Nhận pin trong ca này" trên trang chủ TTAP Driver |
| GET | `/veo/driver/offers` | FR-23: đơn mời kèm biểu tượng "Có pin" và nội dung khai báo |
| POST | `/veo/driver/offers/:id/accept` |  |
| POST | `/veo/driver/offers/:id/decline` |  |
| GET | `/veo/driver/trips/current` |  |
| POST | `/veo/driver/trips/:id/:step` |  |

## `veo/payment.ts`

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| GET | `/veo/trips/:id/payment` | VietQR trước khi khởi hành, sau khi tài xế nhận chuyến |
| PATCH | `/veo/trips/:id/payment-method` | Đổi phương thức (Figma K5q: "Đổi sang trả tiền mặt") |
| POST | `/veo/trips/:id/payment/simulate` | Xác nhận thanh toán mô phỏng khi được phép |
| POST | `/veo/payments/bank-webhook` | Webhook từ dịch vụ đối soát ngân hàng: khớp nội dung "VEO V12345" và số tiền |
| GET | `/veo/promos` | Khách: mã giảm chuyến (đổi từ điểm ReLoop) |
| GET | `/veo/driver/wallet` | Số dư, nợ phí, dòng tiền và lịch sử giao dịch |
| PATCH | `/veo/driver/wallet/bank` | Liên kết ngân hàng mẫu, chỉ dùng bốn số cuối |
| POST | `/veo/driver/wallet/topups` | Tạo mã nạp mô phỏng, hiệu lực 10 phút |
| POST | `/veo/driver/wallet/topups/:id/confirm` | Xác nhận một lần cho đúng chủ ví |
| POST | `/veo/driver/wallet/withdraw` |  |
| GET | `/veo/driver/earnings` |  |

## `veo/auth.routes.ts`

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| POST | `/veo/auth/otp/request` |  |
| POST | `/veo/auth/otp/verify` |  |
| GET | `/veo/me` |  |
| POST | `/veo/auth/login` | Đăng nhập Gmail (hoặc số điện thoại) + mật khẩu; `role` để chặn nhầm app |
| POST | `/veo/auth/register/otp` | Đăng ký: gửi OTP tới số chưa có tài khoản (bản demo luôn 123456) |
| POST | `/veo/auth/register/verify` | Xác minh OTP → mã đăng ký dùng một lần, hạn 30 phút |
| POST | `/veo/auth/register/complete` | Họ tên, Gmail, mật khẩu (+ hồ sơ xe với tài xế) → tạo tài khoản, tài xế ở trạng thái chờ duyệt |
| POST | `/veo/driver/demo-approve` | Bản demo: giả lập TTAP duyệt hồ sơ tài xế |
| POST | `/veo/driver/resubmit` | Hồ sơ bị từ chối: tài xế gửi lại để duyệt lại |
| GET | `/reloop/v1/admin/bag-requests?status=` | Danh sách yêu cầu cấp túi |
| POST | `/reloop/v1/admin/bag-requests/:id/approve` · `/reject` · `/handed` | Duyệt và tạo lô tem / từ chối kèm lý do / xác nhận đã giao |
| PATCH | `/veo/driver/location` | App tài xế gửi vị trí đều đặn khi đang trực tuyến |

## `veo/index.ts` (API đối tác cho ReLoop, ký HMAC)

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| POST | `/partner/v1/notifications` | |
| POST | `/partner/v1/promo-codes` | |
| POST | `/partner/v1/payouts` | |
| GET | `/partner/v1/payouts/:requestId` | |

## Bổ sung đợt nâng cấp (hết hạn đơn, nhắn tin, mật khẩu, ảnh giấy tờ, thu gom, khách tự thả)

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| (tác vụ nền) | `startVeoJobs` mỗi 5 giây | Lời mời quá `OFFER_TTL_S` (20 s) → hết hạn, mời người kế tiếp; tìm quá `SEARCH_TIMEOUT_S` (180 s) → "Không tìm thấy tài xế", pin về Chờ ghép |
| POST | `/veo/driver/offers/:id/accept` | Thân `{ bagFull?: boolean }`: túi đầy → vẫn nhận chuyến, pin về Chờ ghép, tự tắt nhận pin |
| GET / POST | `/veo/trips/:id/messages` | Nhắn tin trong chuyến (khách hoặc tài xế của chuyến). GET đánh dấu đã đọc, trả `canSend`, `peer { name, phone }` để gọi. POST khi chuyến đã xong → 409 `chat_closed` |
| POST | `/veo/auth/password/otp` | Quên mật khẩu: gửi OTP tới số đã có tài khoản (bản demo 123456) |
| POST | `/veo/auth/password/reset` | `{ phone, code, password, role? }` → đặt mật khẩu mới, trả phiên đăng nhập |
| POST | `/veo/me/password` | Đổi mật khẩu (phải đúng mật khẩu hiện tại) |
| PATCH | `/veo/me` | Sửa họ tên, Gmail (409 `email_taken`) |
| POST | `/veo/driver/documents` | `{ kind, photoBase64 }` kind ∈ id_front, id_back, license, vehicle_reg, portrait. Ảnh lưu mã hóa |
| GET | `/reloop/v1/admin/collectors` | Đơn vị thu gom |
| GET | `/reloop/v1/admin/collection-orders?status=open\|collected\|cancelled\|all` | Lệnh thu gom |
| POST | `/reloop/v1/admin/bins/:id/collection-orders` | Quản trị **Báo thu gom** `{ collectorId?, note? }`. Thùng cân xong vượt ngưỡng gần đầy thì hệ thống tự tạo lệnh |
| POST | `/reloop/v1/admin/collection-orders/:id/cancel` | Hủy lệnh đang mở |
| GET | `/reloop/v1/admin/collector/orders` | Tài khoản đơn vị thu gom (vai trò `collector`): lệnh đang mở và đã thu gom |
| POST | `/reloop/v1/admin/collector/orders/:id/accept` | Đơn vị nhận lệnh |
| POST | `/reloop/v1/admin/collector/orders/:id/collect` | `{ binQr, removedKg }`: mã QR phải đúng thùng của lệnh → ghi lần dọn, thùng về 0%, lệnh đóng |
| POST | `/reloop/v1/submissions/:id/self-drop` | Khách tự mang pin đến thùng `{ binQr, lat, lng, clientRequestId, demoBinId? }` (GPS ≤ 50 m) → lệnh mở ngăn; thùng nhận mã lượt gửi thay mã tem |
| GET | `/reloop/v1/self-drop/:code` | Trạng thái lệnh, cờ `canCancel`, kết quả cân và số điểm đã cộng hoặc tạm giữ |
| POST | `/reloop/v1/self-drop/:code/cancel` | Hủy khi thùng chưa nhận lệnh, lượt về "Đã lưu" |

## Web quản trị TTAP và bài kiểm tra ReLoop 10 câu

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| POST | `/veo/admin/login` | Nhân viên vận hành TTAP đăng nhập (email + mật khẩu, sai 5 lần khóa 15 phút). Phiên riêng `veo-admin`, không dùng lẫn với app |
| GET | `/veo/admin/me` · `/veo/admin/overview` | Tài khoản; số hồ sơ chờ duyệt, tài xế hoạt động / trực tuyến, giấy tờ cập nhật, chuyến hôm nay |
| GET | `/veo/admin/drivers?status=pending\|updated\|active\|rejected\|all` | Hồ sơ tài xế kèm danh sách ảnh (`uploadedAt`, `updatedAfterReview`) |
| GET | `/veo/admin/drivers/:userId/documents/:kind` | Ảnh giấy tờ (JPEG, giải mã khi xem) |
| POST | `/veo/admin/drivers/:userId/review` | Duyệt (đủ CCCD hai mặt + GPLX) / từ chối (bắt buộc lý do) |
| POST | `/veo/admin/drivers/:userId/docs-checked` | Đã xem giấy tờ tài xế cập nhật sau khi duyệt |
| GET | `/veo/driver/documents/:kind` | Tài xế xem lại ảnh của mình (ảnh đại diện = `portrait`) |
| GET | `/reloop/v1/driver/safety-quiz` | 10 câu, không kèm đáp án |
| POST | `/reloop/v1/driver/safety-quiz` | Nộp 10 câu → luôn chuyển `pending_review`, trả `score`, `total`, `passScore`, `passed` |
| POST | `/reloop/v1/driver/safety-quiz/retake` | Bị từ chối → làm lại bài |
| GET | `/reloop/v1/admin/drivers/:driverId/quiz` | Quản trị ReLoop xem bài làm từng câu (chọn gì, đúng / sai, đáp án) |
| POST | `/reloop/v1/admin/drivers/:driverId/review` | Duyệt chỉ khi đúng ≥ `quiz_pass_score` (mặc định 8) câu, nếu không 409 `quiz_below_pass`; từ chối bắt buộc lý do |

