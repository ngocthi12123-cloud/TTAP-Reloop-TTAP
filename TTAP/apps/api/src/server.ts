import { openingBalance } from './veo/wallet.js';
import { readFileSync } from 'node:fs';
import { buildApp } from './app.js';
import { config } from './config.js';
import { createPool } from './db.js';
import { migrate } from './migrate.js';
import { startJobs } from './reloop/jobs.js';
import { startVeoJobs } from './veo/index.js';

const db = createPool();
await migrate(db);
await openingBalance(db);
// NFR-17: có chứng chỉ thì chạy HTTPS
const https = config.tlsCertFile && config.tlsKeyFile ? { cert: readFileSync(config.tlsCertFile), key: readFileSync(config.tlsKeyFile) } : undefined;
const app = await buildApp({ db, logger: true, https });
startJobs(app, db, { monitor: config.monitor });
startVeoJobs(app, db);
await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`API chạy ở ${https ? 'https' : 'http'}://localhost:${config.port}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    await db.end();
    process.exit(0);
  });
}
