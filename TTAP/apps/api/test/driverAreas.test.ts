import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setup, SEED, type Harness } from './helpers.js';
import { signVeoToken } from '../src/lib/tokens.js';
import { areaDraft, areaInput } from '../../driver/src/lib/driverAreas.js';

let h: Harness;
describe('Khu vực do tài xế chọn', () => {
  beforeEach(async () => { h = await setup(); });
  afterEach(async () => { await h.close(); });

  it('TTAP lưu quận và địa danh ngoài danh sách, không thay đổi GPS hay giấy tờ', async () => {
    const t = await h.veoLogin(SEED.driverHung.phone);
    await h.db.query(`UPDATE veo.drivers SET profile = '{"licenseClass":"A1"}' WHERE user_id=$1`, [SEED.driverHung.id]);
    const before = (await h.call('GET', '/veo/me', t)).body.user;
    const r = await h.call('PATCH','/veo/driver/areas',t,{areas:[' q.  12 ', '  Hải   Châu, Đà Nẵng  ', 'Mường Tè, Lai Châu']});
    expect(r.status).toBe(200);
    expect(r.body.areas).toEqual(['Quận 12','Hải Châu, Đà Nẵng','Mường Tè, Lai Châu']);
    const me = (await h.call('GET','/veo/me',await h.veoLogin(SEED.driverHung.phone))).body.user;
    expect(me).toEqual({ ...before, profile: {licenseClass:'A1', areas:r.body.areas} });
  });

  it('ReLoop sửa được khu vực cũ mà không đổi trạng thái, vùng phục vụ, tem hay bài thi', async () => {
    const token = await h.reloopLink(await h.veoLogin(SEED.driverHung.phone));
    const url='/reloop/v1/driver/areas';
    const prev=(await h.call('GET',url,token)).body;
    expect(prev.selected).toEqual(['Quận 1','Bình Thạnh','Diên Hồng (Quận 10)']);
    const before=(await h.call('GET','/reloop/v1/driver/eligibility',token)).body;
    const areas=['Cầu Giấy, Hà Nội','Ninh Kiều, Cần Thơ','Thủ Đức'];
    expect((await h.call('PATCH',url,token,{areas})).status).toBe(200);
    expect((await h.call('GET',url,token)).body).toEqual({areas:prev.areas,selected:areas});
    expect((await h.call('GET','/reloop/v1/driver/eligibility',token)).body).toEqual(before);
  });

  it('ReLoop cho đăng ký ở địa danh tùy ý và vẫn yêu cầu bài kiểm tra an toàn', async () => {
    const token=await h.reloopLink(await h.veoLogin(SEED.driverPhuc.phone));
    const areas=['Tam Kỳ','Cẩm Lệ, Đà Nẵng'];
    expect((await h.call('PATCH','/reloop/v1/driver/areas',token,{areas})).status).toBe(409);
    const r=await h.call('POST','/reloop/v1/driver/enrollment',token,{areas,vehicleType:'bike'});
    expect(r.status).toBe(201);
    expect(r.body.next).toBe('safety_quiz');
    expect((await h.call('GET','/reloop/v1/driver/areas',token)).body.selected).toEqual(areas);
  });

  it('Chặn yêu cầu sửa của khách, dữ liệu trống, trùng hoặc vượt giới hạn', async () => {
    const d=await h.veoLogin(SEED.driverHung.phone);
    const t=await h.reloopLink(d);
    const c=await h.customerReady();
    for(const [url,token,wrong] of [['/veo/driver/areas',d,c.veo],['/reloop/v1/driver/areas',t,c.reloop]]) {
      expect((await h.call('PATCH',url,wrong,{areas:['Bắc Ninh']})).status).toBe(403);
      for (const areas of [[],['    '],['Q7','Quận 7'],['a'.repeat(81)], ['Bình Thạnh','binh thanh'], Array.from({length:11},(_,i)=>'Nơi '+i)]) {
        expect((await h.call('PATCH',url,token,{areas})).status).toBe(400);
      }
      expect((await h.call('PATCH',url,token,{areas:['Bắc Ninh'],status:'active'})).status).toBe(400);
    }
  });

  it('Mã phiên hợp lệ nhưng tài khoản không còn tồn tại sẽ được yêu cầu đăng nhập lại', async () => {
    for(const role of ['driver','customer'] as const) {
      const token=await signVeoToken({sub:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',role});
      const r=await h.call('GET','/veo/me',token);
      expect(r.status).toBe(401);
      expect(r.body.code).toBe('unauthorized');
    }
  });
});

it('Gõ không dấu, thêm tên tùy ý, lưu cả địa danh đang gõ và bỏ trùng',()=>{
  const d=areaDraft(['Quận 1']);
  expect(areaInput({...d,query:'go vap'}).values).toEqual(['Quận 1','Gò Vấp']);
  expect(areaInput({...d,query:' Hòa  Vang, Đà Nẵng '}).values).toEqual(['Quận 1','Hòa Vang, Đà Nẵng']);
  expect(areaInput({...d,query:'Q.1'}).valid).toBe(false);
  expect(areaInput({...d,query:'  '}).values).toEqual(['Quận 1']);
  expect(areaInput({...d,query:'7'}).values).toEqual(['Quận 1','Quận 7']);
});
