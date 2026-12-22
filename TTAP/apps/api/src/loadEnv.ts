// Đọc file .env ở thư mục gốc dự án (nếu có) để khỏi phải gõ lại biến môi trường mỗi lần mở terminal.
// Biến đã đặt sẵn trong terminal được ưu tiên hơn giá trị trong .env.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function loadEnv(startDir = dirname(fileURLToPath(import.meta.url))) {
  let dir = startDir;
  for (let i = 0; i < 6; i++) {
    const file = join(dir, '.env');
    if (existsSync(file)) {
      for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (!m || line.trim().startsWith('#')) continue;
        const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
        if (process.env[m[1]] === undefined || process.env[m[1]] === '') process.env[m[1]] = value;
      }
      return file;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

loadEnv();
