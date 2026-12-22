import type { FastifyInstance } from 'fastify';
import type { Db, Queryable } from '../db.js';
import { partnerClient } from '../integration/partner.js';
import { config } from '../config.js';

export type VeoCtx = {
  db: Db;
  /** Gọi API tích hợp của ReLoop, đã ký HMAC */
  reloop: ReturnType<typeof partnerClient>;
  notifyUser: (q: Queryable, userId: string, title: string, body: string, data?: Record<string, unknown>) => Promise<void>;
};

export function makeVeoCtx(app: FastifyInstance, db: Db): VeoCtx {
  return {
    db,
    reloop: partnerClient(app, 'veo', config.reloopBaseUrl),
    async notifyUser(q, userId, title, body, data = {}) {
      await q.query(`INSERT INTO veo.notifications (user_id, source, title, body, data) VALUES ($1,'veo',$2,$3,$4)`, [userId, title, body, JSON.stringify(data)]);
    }
  };
}

// Danh mục miniapp đã duyệt trên nền tảng TTAP
export const MINIAPPS = {
  reloop: {
    id: 'reloop',
    name: 'ReLoop Battery',
    description: 'Gửi pin cũ kèm chuyến xe, tích điểm Eco',
    url: config.miniappUrl,
    // Quyền ReLoop xin: chỉ dữ liệu tối thiểu (NFR-22 bản activity)
    scopes: [
      { id: 'account_id', label: 'Mã tài khoản TTAP (không gồm tên, số điện thoại)' },
      { id: 'trip_context', label: 'Mã chuyến có gửi pin' },
      { id: 'handover_location', label: 'Vị trí để tìm và xác nhận thùng khi gửi pin' },
      { id: 'camera', label: 'Camera để quét mã thùng khi tự mang pin đến' }
    ],
    // Quyền ReLoop xin trên app tài xế (Figma RP)
    driverScopes: [
      { id: 'account_id', label: 'Mã tài khoản tài xế (không gồm họ tên, số điện thoại)' },
      { id: 'trip_context', label: 'Đơn chuyến có gửi pin và khai báo của khách' },
      { id: 'camera', label: 'Camera để quét tem túi và mã thùng' },
      { id: 'scan_location', label: 'Vị trí lúc quét túi và thả vào thùng' },
      { id: 'secure_storage', label: 'Lưu trữ mã hóa lượt quét khi mất mạng' }
    ]
  }
} as const;
export type MiniappId = keyof typeof MINIAPPS;
