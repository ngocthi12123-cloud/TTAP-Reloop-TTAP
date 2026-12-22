import type { FastifyInstance } from 'fastify';
import type { Db } from '../db.js';
import { config } from '../config.js';
import { partnerClient } from '../integration/partner.js';
import { makeNotifier } from './notify.js';
import { reloopCustomerRoutes } from './customer.routes.js';
import { reloopDriverRoutes } from './driver.routes.js';
import { reloopAdminRoutes } from './admin.routes.js';
import { reloopIntegrationRoutes } from './integration.routes.js';
import { verifyReloop } from '../lib/tokens.js';
import { requireCustomer, requireDriver } from './common.js';
import { demoBinLocations } from './deposit.js';
import { reloopBinRoutes } from './bin.routes.js';

/**
 * Dịch vụ ReLoop:
 *  - /reloop/v1        API cho miniapp (khách, tài xế) và web quản trị
 *  - /integration/v1   API tích hợp cho TTAP (ký HMAC)
 *  - /bins/v1          API cho thiết bị thùng thông minh (ký HMAC theo từng thùng)
 */
export async function reloopService(app: FastifyInstance, { db }: { db: Db }) {
  const notify = makeNotifier(app);
  const veo = partnerClient(app, 'reloop', config.veoBaseUrl);
  await app.register(async (r) => {
    r.get('/bins/demo-locations', async (req) => {
      const claims = await verifyReloop(req);
      if (claims.role === 'driver') await requireDriver(req, db);
      else await requireCustomer(req, db);
      return { bins: await demoBinLocations(db) };
    });
    await reloopCustomerRoutes(r, { db, notify, veo });
    await reloopDriverRoutes(r, { db, notify });
    await reloopAdminRoutes(r, { db, notify, veo });
  }, { prefix: '/reloop/v1' });
  await app.register(async (r) => reloopIntegrationRoutes(r, { db, notify }), { prefix: '/integration/v1' });
  await app.register(async (r) => reloopBinRoutes(r, { db, notify }), { prefix: '/bins/v1' });
}
