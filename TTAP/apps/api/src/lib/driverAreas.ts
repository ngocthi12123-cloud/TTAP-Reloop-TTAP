import { z } from 'zod';
import { areaKey, areaProblem, cleanArea, MAX_AREAS } from '../../../driver/src/lib/driverAreas.js';

const name = z.string().max(256).transform(cleanArea).refine(s => !areaProblem(s), 'Tên khu vực phải có từ 1 đến 80 ký tự');
export const driverAreas = z.array(name).min(1, 'Hãy chọn ít nhất một khu vực').max(MAX_AREAS, 'Chọn tối đa 10 khu vực')
  .refine(names => new Set(names.map(areaKey)).size === names.length, 'Khu vực không được trùng nhau');
