import { config } from './config.js';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createPool, withTx, type Db } from './db.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/** Chạy lần lượt các file .sql chưa chạy. */
export async function migrate(db: Db) {
  await db.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (name text PRIMARY KEY, run_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await db.query('SELECT name FROM public.schema_migrations')).rows.map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    // Không đưa các thùng mô phỏng và khóa thử nghiệm vào hệ thống vận hành.
    if (done.has(f) || (config.isProduction && f.endsWith('.local.sql'))) continue;
    const sql = await readFile(path.join(dir, f), 'utf8');
    await withTx(db, async (tx) => {
      await tx.query(sql);
      await tx.query('INSERT INTO public.schema_migrations (name) VALUES ($1)', [f]);
    });
    console.log(`  ✓ ${f}`);
  }
}

/** Xóa sạch hai schema rồi chạy lại (chỉ dùng cho dev và kiểm thử). */
export async function resetDatabase(db: Db) {
  await db.query('DROP SCHEMA IF EXISTS reloop CASCADE; DROP SCHEMA IF EXISTS veo CASCADE; DROP TABLE IF EXISTS public.schema_migrations;');
  await migrate(db);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const db = createPool();
  const reset = process.argv.includes('--reset');
  (reset ? resetDatabase(db) : migrate(db))
    .then(() => console.log('Migrate xong.'))
    .catch((e) => { console.error(e); process.exitCode = 1; })
    .finally(() => db.end());
}
