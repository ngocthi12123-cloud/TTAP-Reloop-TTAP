import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

/**
 * NFR-17: mã hóa dữ liệu lưu trữ bằng AES-256-GCM.
 * Khóa lấy từ DATA_KEY (32 byte base64). Máy dev không đặt khóa thì dùng khóa suy ra từ một chuỗi cố định
 * và in cảnh báo; production bắt buộc đặt DATA_KEY.
 */
let warned = false;
function key(): Buffer {
  if (config.dataKey) {
    const k = Buffer.from(config.dataKey, 'base64');
    if (k.length !== 32) throw new Error('DATA_KEY phải là 32 byte mã hóa base64');
    return k;
  }
  if (config.isProduction) throw new Error('Thiếu DATA_KEY khi chạy production');
  if (!warned) { warned = true; console.warn('[crypto] Chưa đặt DATA_KEY, đang dùng khóa dev. Không dùng cho dữ liệu thật.'); }
  return createHash('sha256').update('reloop-dev-data-key').digest();
}

/** Định dạng: 'RLE1' | iv(12) | tag(16) | ciphertext */
export function encrypt(plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([Buffer.from('RLE1'), iv, c.getAuthTag(), body]);
}

export function decrypt(blob: Buffer): Buffer {
  if (blob.subarray(0, 4).toString() !== 'RLE1') throw new Error('Không phải dữ liệu đã mã hóa của ReLoop');
  const iv = blob.subarray(4, 16), tag = blob.subarray(16, 32), body = blob.subarray(32);
  const d = createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]);
}

export function dataDir() {
  return config.dataDir || path.resolve(process.cwd(), '.data');
}

/** Lưu tệp đã mã hóa, trả về tên tệp tương đối. */
export async function saveEncrypted(folder: string, name: string, plain: Buffer) {
  const dir = path.join(dataDir(), folder);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${name}.enc`);
  await writeFile(file, encrypt(plain));
  return path.join(folder, `${name}.enc`);
}

export async function readEncrypted(rel: string) {
  const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  return decrypt(await readFile(path.join(dataDir(), safe)));
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
