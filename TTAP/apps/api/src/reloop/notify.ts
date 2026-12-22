import type { FastifyInstance } from 'fastify';
import { partnerClient } from '../integration/partner.js';
import { config } from '../config.js';

/**
 * ReLoop không có kênh push riêng: nhờ TTAP gửi thông báo tới khách/tài xế
 * qua API đối tác. Chỉ gọi SAU KHI giao dịch đã ghi xong (FR-27).
 */
export function makeNotifier(app: FastifyInstance) {
  const toVeo = partnerClient(app, 'reloop', config.veoBaseUrl);
  return async function notify(externalUserId: string, title: string, body: string, data: Record<string, unknown> = {}) {
    try {
      const r = await toVeo('POST', '/partner/v1/notifications', { externalUserId, title, body, data });
      if (r.status >= 400) app.log.warn({ status: r.status }, 'Gửi thông báo qua TTAP thất bại');
    } catch (err) {
      app.log.warn({ err }, 'Không gọi được TTAP để gửi thông báo');
    }
  };
}
export type Notifier = ReturnType<typeof makeNotifier>;
