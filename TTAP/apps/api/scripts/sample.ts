import { createPool } from '../src/db.js';
import { addSamples } from '../src/seed.js';

const db = createPool();
try {
  const result = await addSamples(db);
  console.log(`Đã thêm ${result.trips} chuyến đã kết thúc và ${result.tags} tem túi. Giữ nguyên các lượt đã ghi nhận.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Không nạp được dữ liệu.');
  process.exitCode = 1;
} finally { await db.end(); }
