// FR-15: bài kiểm tra an toàn 10 câu, đạt từ quiz_pass_score (mặc định 8) câu đúng. Đáp án chỉ nằm ở máy chủ.
export const QUIZ = [
  { q: 'Khách đưa pin bị phồng, anh/chị làm gì?', options: ['Vẫn nhận, bỏ riêng một túi', 'Từ chối nhận và chọn lý do trong app', 'Nhận rồi báo sau'], answer: 1 },
  { q: 'Túi pin đang chở nóng lên bất thường?', options: ['Chạy nhanh tới thùng', 'Dừng nơi thoáng, đặt túi xa người, bấm Báo sự cố', 'Đổ nước vào túi'], answer: 1 },
  { q: 'Giữ túi pin trên xe tối đa bao lâu?', options: ['Theo thời hạn hệ thống báo trong app', 'Đến khi đầy túi', 'Không giới hạn'], answer: 0 },
  { q: 'Trước khi quét túi nhận pin của khách, cần kiểm tra gì?', options: ['Chỉ cần đếm đủ số túi', 'Đầu cực đã dán băng keo, đúng loại và số viên như khai báo', 'Không cần kiểm tra, khách đã khai báo'], answer: 1 },
  { q: 'Số viên hoặc loại pin không khớp với khai báo?', options: ['Bấm "Báo cáo sai khai báo", không quét túi', 'Vẫn quét túi cho nhanh', 'Tự sửa lại khai báo giúp khách'], answer: 0 },
  { q: 'Túi thu gom đã đầy mà vẫn có đơn kèm pin?', options: ['Nhét thêm vào túi', 'Từ chối cả chuyến', 'Chọn "Túi đầy · không nhận pin" và tắt "Nhận pin trong ca này"'], answer: 2 },
  { q: 'Loại nào ReLoop KHÔNG nhận?', options: ['Pin AA, AAA', 'Ắc quy chì xe máy, pin xe điện', 'Pin cúc áo'], answer: 1 },
  { q: 'Muốn thùng mở ngăn để thả túi, cần làm gì?', options: ['Đứng sát thùng, quét mã thùng rồi quét tem túi', 'Quét tem túi từ xa ở bất kỳ đâu', 'Để túi cạnh thùng rồi chụp ảnh'], answer: 0 },
  { q: 'Đã gửi lệnh mà thùng chưa mở ngăn?', options: ['Quét liên tục tới khi mở', 'Để túi cạnh thùng rồi đi', 'Không gửi lệnh lặp; nếu ngăn chưa mở thì báo sự cố hoặc chọn thùng khác'], answer: 2 },
  { q: 'Túi pin bốc khói hoặc cháy?', options: ['Dùng nước dập ngay', 'Mở túi lấy pin ra', 'Tránh xa, đưa mọi người ra xa, gọi 114'], answer: 2 }
];

/** Chấm bài: số câu đúng và đúng/sai từng câu (chỉ máy chủ biết đáp án). */
export function gradeQuiz(answers: number[]) {
  const items = QUIZ.map((x, i) => ({ index: i, question: x.q, options: x.options, chosen: answers[i] ?? -1, correct: x.answer, isCorrect: answers[i] === x.answer }));
  return { score: items.filter((x) => x.isCorrect).length, total: QUIZ.length, items };
}
