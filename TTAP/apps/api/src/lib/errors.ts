/** Lỗi nghiệp vụ trả về cho client: mã máy đọc + câu tiếng Việt cho người dùng. */
export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (code: string, msg: string, details?: unknown) => new AppError(400, code, msg, details);
export const unauthorized = (msg = 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn') => new AppError(401, 'unauthorized', msg);
export const forbidden = (msg = 'Bạn không có quyền thực hiện thao tác này') => new AppError(403, 'forbidden', msg);
export const notFound = (msg = 'Không tìm thấy dữ liệu') => new AppError(404, 'not_found', msg);
export const conflict = (code: string, msg: string, details?: unknown) => new AppError(409, code, msg, details);
export const unprocessable = (code: string, msg: string, details?: unknown) => new AppError(422, code, msg, details);
