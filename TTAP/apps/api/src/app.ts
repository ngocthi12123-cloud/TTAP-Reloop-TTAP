import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { ZodError } from 'zod';
import { AppError } from './lib/errors.js';
import type { Db } from './db.js';
import { veoService } from './veo/index.js';
import { reloopService } from './reloop/index.js';

export async function buildApp({ db, logger = false, https }: { db: Db; logger?: boolean; https?: { key: Buffer; cert: Buffer } }) {
  // NFR-18: nhật ký kỹ thuật không chứa mã truy cập, chữ ký, mật khẩu, mã OTP
  const loggerOpts = logger ? { level: 'info', redact: ['req.headers.authorization', 'req.headers["x-signature"]', 'req.body.password', 'req.body.code', 'req.body.token'] } : false;
  // Ảnh chụp (giấy tờ, tem, sự cố) gửi dạng base64 nên nới giới hạn thân bản tin lên 8 MB
  const app = (https ? Fastify({ logger: loggerOpts, https, bodyLimit: 8 * 1024 * 1024 }) : Fastify({ logger: loggerOpts, bodyLimit: 8 * 1024 * 1024 })) as unknown as FastifyInstance;
  // NFR-17: khi chạy HTTPS, buộc trình duyệt luôn dùng kết nối mã hóa
  if (https) app.addHook('onSend', async (_req, reply) => { reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains'); });

  // Giữ nguyên thân bản tin để kiểm tra chữ ký HMAC
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as any).rawBody = body;
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch {
      done(new AppError(400, 'invalid_json', 'Dữ liệu gửi lên không phải JSON hợp lệ'), undefined);
    }
  });

  await app.register(cors, { origin: true, methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] });

  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({ code: err.code, message: err.message, details: err.details });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: 'validation_error', message: 'Dữ liệu gửi lên không hợp lệ', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    const status = (err as FastifyError).statusCode;
    if (status && status < 500) return reply.code(status).send({ code: 'bad_request', message: err.message });
    req.log.error({ err }, 'Lỗi máy chủ');
    return reply.code(500).send({ code: 'internal_error', message: 'Có lỗi ở máy chủ, vui lòng thử lại' });
  });

  app.get('/health', async () => ({ ok: true, service: 'veo+reloop', time: new Date().toISOString() }));

  await app.register(async (r) => veoService(r, { db }));
  await app.register(async (r) => reloopService(r, { db }));
  return app;
}
