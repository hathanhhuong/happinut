// Chạy Code.gs + Shared.gs trong một Google Sheet giả lập (bộ nhớ) để kiểm tra luồng server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import vm from 'node:vm';

// Đối tượng "nuốt" mọi lời gọi định dạng (setFontWeight, setBackground…) và trả lại chính nó
function chain(extra = {}) {
  const p = new Proxy(extra, { get: (t, k) => (k in t ? t[k] : () => p) });
  return p;
}

function makeSheet(name) {
  const data = [];
  const sheet = {
    name,
    data,
    getName: () => name,
    getLastRow: () => data.length,
    getDataRange: () => ({ getValues: () => data.map((r) => [...r]) }),
    appendRow: (row) => data.push([...row]),
    getRange: (r, c) => chain({
      setValues(vals) {
        vals.forEach((row, i) => row.forEach((v, j) => {
          while (data.length < r + i) data.push([]);
          data[r - 1 + i][c - 1 + j] = v;
        }));
        return this;
      },
      setValue(v) {
        while (data.length < r) data.push([]);
        data[r - 1][c - 1] = v;
        return this;
      },
    }),
  };
  return chain(sheet);
}

function formatDate(d, tz, fmt) {
  const p = (n) => String(n).padStart(2, '0');
  return fmt.replace('yyyy', d.getFullYear()).replace('yy', String(d.getFullYear()).slice(2))
    .replace('MM', p(d.getMonth() + 1)).replace('dd', p(d.getDate())).replace('HH', p(d.getHours())).replace('mm', p(d.getMinutes()));
}

function makeEnv() {
  const sheets = new Map();
  const mails = [];
  const cache = new Map();
  const props = new Map();
  const files = [];
  const folders = [];
  const folder = {
    getId: () => 'f1',
    getFiles: () => {
      const list = files.map((f) => ({
        getName: () => f.name ?? f.blob.name, getMimeType: () => f.mime ?? f.blob.type, getId: () => f.id,
        getLastUpdated: () => new Date(f.updated ?? 0), setSharing: (a, p) => { f.sharing = [a, p]; },
      }));
      return { hasNext: () => list.length > 0, next: () => list.shift() };
    },
    createFile: (blob) => {
      const f = { id: 'file' + (files.length + 1), blob, sharing: null };
      files.push(f);
      return { getId: () => f.id, setSharing: (a, p) => { f.sharing = [a, p]; } };
    },
  };
  const ss = chain({
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => { const s = makeSheet(n); sheets.set(n, s); return s; },
    getSheets: () => [...sheets.values()],
    getUrl: () => 'https://docs.google.com/spreadsheets/d/test',
  });
  const ctx = {
    console: { log: () => {}, error: console.error },
    SpreadsheetApp: chain({ getActive: () => ss, flush: () => {} }),
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, v) }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType: () => ({ body: JSON.parse(s) }) }) },
    Utilities: {
      formatDate,
      getUuid: () => randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      base64Decode: (b64) => [...Buffer.from(b64, 'base64')],
      newBlob: (bytes, type, name) => ({ bytes, type, name }),
      computeDigest: (alg, s) => [...createHash('sha256').update(s, 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
    },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'anyone' }, Permission: { VIEW: 'view' },
      getFolderById: (id) => { if (id !== 'f1') throw new Error('not found'); return folder; },
      createFolder: (name) => { folders.push(name); return folder; },
    },
    MailApp: { sendEmail: (m) => mails.push(m) },
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
  };
  vm.createContext(ctx);
  const code = ['Shared.gs', 'Code.gs'].map((f) => readFileSync(new URL(`../apps-script/${f}`, import.meta.url), 'utf8')).join('\n');
  // const/let ở top-level của vm không gắn vào ctx → chạy và xuất các hàm cần dùng
  vm.runInContext(code + '\n;globalThis.__api = { setup, migrateV1, doGet, doPost };', ctx);
  const api = ctx.__api;
  const table = (name) => {
    const [h, ...rows] = sheets.get(name).data;
    return rows.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
  };
  return {
    sheets, mails, api, props, cache, table, files, folders,
    get: (params) => api.doGet({ parameter: params }).body,
    post: (body) => api.doPost({ postData: { contents: JSON.stringify(body) } }).body,
  };
}

const person = { name: 'Nguyễn Văn A', phone: '0912 345 678', note: '' };
const atBuilding = { ...person, type: 'BUILDING', building: 'Golden An Khánh', tower: 'A', apartment: '1205' };
const inHanoi = { ...person, type: 'ADDRESS', province: 'Thành phố Hà Nội', ward: 'Phường Ba Đình', street: '12 Phố Huế' };
const inHcm = { ...person, type: 'ADDRESS', province: 'Thành phố Hồ Chí Minh', ward: 'Phường Bến Thành', street: '1 Lê Lợi' };
const stockOf = (env, id) => env.table('Products').find((p) => p.id === id).stock_g;

test('setup tạo đủ 7 sheet với dữ liệu mẫu', () => {
  const env = makeEnv();
  env.api.setup();
  for (const n of ['Products', 'Vouchers', 'Delivery_Zones', 'Orders', 'Order_Items', 'Stock_Transactions', 'Settings']) assert.ok(env.sheets.get(n), n);
  assert.equal(env.table('Products').length, 13);
  assert.equal(env.table('Delivery_Zones').length, 6);
  assert.equal(env.sheets.get('Orders').data.length, 1, 'Orders chỉ có tiêu đề');
});

test('catalog: ẩn giá vốn & email chủ shop, có voucher auto, vùng giao', () => {
  const env = makeEnv();
  env.api.setup();
  const c = env.get({ action: 'catalog' });
  assert.ok(c.ok);
  assert.equal(c.products.length, 13);
  assert.equal(c.products[0].cost_per_kg, undefined);
  assert.equal(c.products[0].stock_g, 8000);
  assert.equal(c.settings.notify_email, undefined);
  assert.deepEqual(c.vouchers.map((v) => v.code), ['GIAM6']);
  assert.deepEqual(c.promos.map((p) => p.code).sort(), ['GIAM30K', 'GIAM6']);
  assert.equal(c.zones.length, 6);
});

test('đặt đơn chung cư 350k: giảm 6%, freeship, trừ kho, ghi Order_Items, chống trùng, tra cứu', () => {
  const env = makeEnv();
  env.api.setup();
  const body = {
    action: 'placeOrder', customer: atBuilding, payment: 'BANK', request_id: 'req-1',
    items: [{ id: 'dieu-toi-ot', size: '500', qty: 1, price: 1 }, { id: 'mix-5-hat', size: '250', qty: 1 }], // "price" giả bị bỏ qua
    subtotal: 1, total: 1,
  };
  const res = env.post(body);
  assert.ok(res.ok, res.message);
  const o = res.order;
  assert.equal(o.subtotal, 350000);
  assert.equal(o.discount, 21000);
  assert.equal(o.shipping, 0);
  assert.equal(o.total, 329000);
  assert.equal(o.voucher, 'GIAM6');
  assert.equal(o.address, 'Căn 1205, Tòa A, Golden An Khánh');
  assert.equal(o.zone, 'Golden An Khánh');
  assert.match(o.order_id, /^HN-\d{6}-001$/);

  const [row] = env.table('Orders');
  assert.equal(row.phone, "'0912345678");
  assert.equal(row.status, 'Chờ xác nhận');
  assert.equal(row.customer_type, 'BUILDING');
  assert.equal(row.tower, 'A');
  assert.equal(row.cost, 0.5 * 290000 + 0.25 * 270000);
  assert.equal(row.request_id, 'req-1');

  assert.equal(env.table('Order_Items').length, 2);
  assert.equal(stockOf(env, 'dieu-toi-ot'), 3500);
  assert.equal(stockOf(env, 'mix-5-hat'), 2250);
  const moves = env.table('Stock_Transactions');
  assert.deepEqual(moves.map((m) => [m.type, m.grams]), [['XUAT_DON', -500], ['XUAT_DON', -250]]);
  assert.equal(env.table('Vouchers').find((v) => v.code === 'GIAM6').used_count, 1);
  assert.equal(env.mails.length, 1);
  assert.match(env.mails[0].subject, /329\.000₫/);

  const again = env.post(body);
  assert.ok(again.duplicate);
  assert.equal(again.order.order_id, o.order_id);
  assert.equal(env.table('Orders').length, 1, 'gửi lại cùng request_id không tạo đơn mới');
  assert.equal(stockOf(env, 'dieu-toi-ot'), 3500, 'không trừ kho lần 2');

  const tr = env.get({ action: 'track', id: o.order_id.toLowerCase(), phone: '+84912345678' });
  assert.ok(tr.ok);
  assert.equal(tr.order.total, 329000);
  assert.equal(tr.order.status, 'Chờ xác nhận');
  assert.equal(env.get({ action: 'track', id: o.order_id, phone: '0999999999' }).ok, false);
});

test('phí ship theo vùng, FREESHIP cộng 6%, mã sai, chung cư lạ', () => {
  const env = makeEnv();
  env.api.setup();
  const small = [{ id: 'chia-uc', size: '250', qty: 1 }];
  assert.equal(env.post({ action: 'placeOrder', customer: inHanoi, items: small }).order.shipping, 25000);
  assert.equal(env.post({ action: 'placeOrder', customer: inHcm, items: small }).order.shipping, 35000);
  const stacked = env.post({ action: 'placeOrder', customer: inHanoi, voucher: 'freeship', items: [{ id: 'dieu-toi-ot', size: '500', qty: 1 }, { id: 'mix-5-hat', size: '250', qty: 1 }] });
  assert.equal(stacked.order.discount, 21000);
  assert.equal(stacked.order.shipping, 0);
  assert.equal(stacked.order.voucher, 'GIAM6+FREESHIP');
  assert.equal(env.post({ action: 'placeOrder', customer: inHanoi, items: small, voucher: 'KHONGCO' }).code, 'VOUCHER');
  assert.equal(env.post({ action: 'placeOrder', customer: inHanoi, items: small, voucher: 'HETHAN' }).code, 'VOUCHER');
  assert.match(env.post({ action: 'placeOrder', customer: { ...atBuilding, building: 'Chung cư lạ' }, items: small }).message, /chưa có trong danh sách/);
  assert.match(env.post({ action: 'placeOrder', customer: { ...atBuilding, apartment: '' }, items: small }).message, /căn hộ/);
  assert.match(env.post({ action: 'placeOrder', customer: { ...inHanoi, phone: '123' }, items: small }).message, /điện thoại/);
  assert.equal(env.post({ action: 'placeOrder', customer: inHanoi, items: small, website: 'spam' }).ok, false);
  assert.equal(env.table('Orders').length, 3, 'chỉ 3 đơn hợp lệ được ghi');

  const cv = env.post({ action: 'checkVoucher', code: 'FREESHIP', items: [{ id: 'dieu-rang-muoi', size: '500', qty: 2 }], address: inHanoi });
  assert.ok(cv.ok);
  assert.equal(cv.applied, true);
});

test('combo trừ kho từng thành phần; hết hàng thì chặn', () => {
  const env = makeEnv();
  env.api.setup();
  const res = env.post({ action: 'placeOrder', customer: atBuilding, items: [{ id: 'combo-van-phong', size: '500', qty: 1 }] });
  assert.ok(res.ok, res.message);
  assert.equal(stockOf(env, 'dieu-rang-muoi'), 7800);
  assert.equal(stockOf(env, 'mac-ca'), 450);
  assert.equal(stockOf(env, 'oc-cho-my'), 2850);
  assert.match(env.post({ action: 'placeOrder', customer: atBuilding, items: [{ id: 'combo-van-phong', size: '500', qty: 4 }] }).message, /chỉ còn 3 gói/);
  assert.match(env.post({ action: 'placeOrder', customer: atBuilding, items: [{ id: 'de-cuoi', size: '250', qty: 1 }] }).message, /hết hàng/);
});

test('admin: đăng nhập, khoá sau 5 lần sai, chặn khi không có token', () => {
  const env = makeEnv();
  env.api.setup();
  assert.match(env.post({ action: 'admin.login', password: 'x' }).message, /Chưa đặt mật khẩu/);
  env.props.set('ADMIN_PASSWORD', 'dung-mat-khau');
  for (let i = 0; i < 5; i++) assert.equal(env.post({ action: 'admin.login', password: 'sai' }).message, 'Sai mật khẩu');
  assert.match(env.post({ action: 'admin.login', password: 'dung-mat-khau' }).message, /15 phút/);
  env.cache.delete('admin_fails'); // giả lập hết 15 phút
  const ok = env.post({ action: 'admin.login', password: 'dung-mat-khau' });
  assert.ok(ok.ok);
  assert.match(ok.token, /^[a-f0-9]{64}$/);
  assert.equal(env.post({ action: 'admin.data' }).code, 'AUTH');
  assert.equal(env.post({ action: 'admin.data', token: 'a'.repeat(64) }).code, 'AUTH');
  const data = env.post({ action: 'admin.data', token: ok.token });
  assert.ok(data.ok);
  assert.equal(data.products[0].cost_per_kg, 280000, 'admin thấy giá vốn');
  env.post({ action: 'admin.logout', token: ok.token });
  assert.equal(env.post({ action: 'admin.data', token: ok.token }).code, 'AUTH');
});

function adminEnv() {
  const env = makeEnv();
  env.api.setup();
  env.props.set('ADMIN_PASSWORD', 'pw');
  const token = env.post({ action: 'admin.login', password: 'pw' }).token;
  env.admin = (action, body = {}) => env.post({ action: 'admin.' + action, token, ...body });
  return env;
}

test('admin: chuyển trạng thái đơn, ngày giao mặc định, huỷ thì hoàn kho', () => {
  const env = adminEnv();
  const { order } = env.post({ action: 'placeOrder', customer: atBuilding, items: [{ id: 'granola', size: '500', qty: 2 }] });
  assert.equal(stockOf(env, 'granola'), 2000);
  assert.match(env.admin('updateOrder', { order_id: order.order_id, status: 'Hoàn tất' }).message, /Không thể chuyển/);
  const confirmed = env.admin('updateOrder', { order_id: order.order_id, status: 'Đã xác nhận' });
  assert.ok(confirmed.ok, confirmed.message);
  assert.match(confirmed.order.delivery_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(confirmed.order.history, /Đã xác nhận/);
  assert.match(env.admin('updateOrder', { order_id: order.order_id, status: 'Huỷ' }).message, /lý do/);
  const cancelled = env.admin('updateOrder', { order_id: order.order_id, status: 'Huỷ', cancel_reason: 'Khách đổi ý' });
  assert.ok(cancelled.ok);
  assert.equal(stockOf(env, 'granola'), 3000, 'hoàn lại 1000g');
  assert.equal(env.table('Stock_Transactions').at(-1).type, 'HOAN_DON');
  assert.match(env.admin('updateOrder', { order_id: order.order_id, status: 'Đã xác nhận' }).message, /Không thể chuyển/);
  const second = env.post({ action: 'placeOrder', customer: atBuilding, items: [{ id: 'chia-uc', size: '250', qty: 1 }] }).order;
  env.admin('updateOrder', { order_id: second.order_id, status: 'Đã xác nhận', delivery_date: '2099-01-01' });
  env.admin('updateOrder', { order_id: second.order_id, status: 'Đang giao' });
  const done = env.admin('updateOrder', { order_id: second.order_id, status: 'Hoàn tất' });
  assert.notEqual(done.order.delivery_date, '2099-01-01', 'giao xong sớm → ghi ngày giao thực tế');
  const paid = env.admin('updateOrder', { order_id: order.order_id, paid: true });
  assert.equal(paid.order.paid, true);
  assert.equal(env.get({ action: 'track', id: order.order_id, phone: person.phone }).order.cancel_reason, 'Khách đổi ý');
});

test('admin: thêm/sửa sản phẩm, nhập kho tính giá vốn bình quân, báo hỏng', () => {
  const env = adminEnv();
  assert.match(env.admin('saveProduct', { isNew: true, product: { id: 'Hạt Lạ', name: 'X', price_250: 1 } }).message, /Mã sản phẩm/);
  assert.match(env.admin('saveProduct', { isNew: true, product: { id: 'hat-la', name: 'X' } }).message, /giá/);
  const created = env.admin('saveProduct', { isNew: true, product: { id: 'hat-la', name: 'Hạt lạ', category: 'Hạt mix', price_250: 80000, track_stock: true, active: true } });
  assert.ok(created.ok, created.message);
  assert.equal(env.get({ action: 'catalog' }).products.find((p) => p.id === 'hat-la').stock_g, 0);
  assert.ok(env.admin('saveProduct', { product: { id: 'mac-ca', price_500: 185000, name: 'Hạt mắc ca' } }).ok);
  assert.equal(env.table('Products').find((p) => p.id === 'mac-ca').price_500, 185000);

  // mắc ca: 600g giá 240k/kg; nhập 1000g giá 300.000₫ → (144k + 300k) / 1,6kg = 277.500₫/kg
  const nhap = env.admin('stockMove', { product_id: 'mac-ca', type: 'NHAP', grams: 1000, cost: 300000, note: 'Lô tháng 12' });
  assert.ok(nhap.ok, nhap.message);
  assert.equal(nhap.product.stock_g, 1600);
  assert.equal(nhap.product.cost_per_kg, 277500);
  assert.match(env.admin('stockMove', { product_id: 'mac-ca', type: 'HONG', grams: 5000 }).message, /chỉ còn/);
  assert.equal(env.admin('stockMove', { product_id: 'mac-ca', type: 'HONG', grams: 100 }).product.stock_g, 1500);
  assert.deepEqual(env.table('Stock_Transactions').map((m) => m.type), ['NHAP', 'HONG']);
});

test('migrateV1: nâng cấp Sheet bản cũ, giữ dữ liệu, chạy lại an toàn', () => {
  const env = makeEnv();
  const add = (name, rows) => { const s = env.sheets.set(name, makeSheet(name)).get(name); rows.forEach((r) => s.data.push(r)); };
  add('Products', [
    ['id', 'name', 'category', 'price_250', 'price_500', 'sale_250', 'sale_500', 'image_url', 'short_desc', 'description', 'ingredients', 'nutrition', 'shelf_life', 'stock_250', 'stock_500', 'active', 'sort'],
    ['dieu', 'Điều', 'Hạt điều', 100000, 190000, '', '', '', '', '', '', '', '', 4, 2, true, 1],
    ['xoai', 'Xoài sấy', 'Xoài sấy', '', 120000, '', '', '', '', '', '', '', '', '', '', true, 2],
    ['de', 'Dẻ', 'Hạt dẻ cười', 130000, 250000, '', '', '', '', '', '', '', '', '', 0, true, 3],
  ]);
  add('Vouchers', [['code', 'type', 'value', 'min_order', 'max_uses', 'used_count', 'start_date', 'end_date', 'active', 'public', 'note'], ['GIAM30K', 'FIXED', 30000, 300000, 100, 3, '', '', true, true, '']]);
  add('Orders', [
    ['order_id', 'created_at', 'name', 'phone', 'address', 'province', 'note', 'items', 'subtotal', 'shipping', 'discount', 'voucher', 'total', 'payment', 'status', 'paid', 'items_json'],
    ['HN-261226-001', new Date(), 'Khách cũ', "'0912345678", '1 Phố Huế', 'Hà Nội', '', 'Điều 250g × 2', 200000, 30000, 0, '', 230000, 'COD', 'Mới', false, '[]'],
  ]);
  add('Settings', [['key', 'value'], ['ship_fee', 30000], ['freeship_threshold', 600000]]);

  const log = env.api.migrateV1();
  assert.ok(log.some((l) => /de/.test(l) && /nhập tay/.test(l)), 'báo sản phẩm cần nhập tồn tay');
  const products = env.table('Products');
  assert.equal(products[0].stock_g, 4 * 250 + 2 * 500);
  assert.equal(products[0].old_stock_250, 4, 'cột cũ được giữ, đổi tên');
  assert.equal(products[1].stock_g, undefined, 'cả 2 trống = không giới hạn');
  assert.equal(env.table('Orders')[0].status, 'Chờ xác nhận');
  assert.equal(env.table('Orders')[0].name, 'Khách cũ');
  assert.equal(env.table('Vouchers').find((v) => v.code === 'GIAM30K').used_count, 3);
  assert.ok(env.table('Vouchers').find((v) => v.code === 'GIAM6'));
  const zones = env.table('Delivery_Zones');
  assert.equal(zones.find((z) => z.id === 'HN').freeship_min, 600000, 'lấy ngưỡng freeship cũ');
  assert.equal(zones.find((z) => z.id === 'KHAC').ship_fee, 30000);
  assert.equal(env.table('Settings').find((s) => s.key === 'default_lead_days').value, 1);

  const headersBefore = env.sheets.get('Orders').data[0].length;
  assert.equal(env.api.migrateV1().length, 0, 'chạy lần 2 không đổi gì');
  assert.equal(env.sheets.get('Orders').data[0].length, headersBefore);

  const res = env.post({ action: 'placeOrder', customer: inHanoi, items: [{ id: 'dieu', size: '500', qty: 1 }] });
  assert.ok(res.ok, res.message);
  assert.equal(res.order.order_id.endsWith('-001') || res.order.order_id.endsWith('-002'), true);
  assert.equal(env.table('Products')[0].stock_g, 1500);
});

test('chặn công thức trong dữ liệu khách', () => {
  const env = makeEnv();
  env.api.setup();
  const res = env.post({ action: 'placeOrder', customer: { ...atBuilding, name: '=HYPERLINK("x")', tower: '+A' }, items: [{ id: 'chia-uc', size: '250', qty: 1 }] });
  assert.ok(res.ok, res.message);
  const [o] = env.table('Orders');
  assert.equal(o.name, `'=HYPERLINK("x")`);
  assert.equal(o.tower, "'+A");
});

test('admin.uploadImage: cần đăng nhập, chặn file sai, lưu Drive và ghi image_url', () => {
  const env = makeEnv();
  env.api.setup();
  env.props.set('ADMIN_PASSWORD', 'secret');
  const png = 'data:image/png;base64,' + Buffer.from('fake-png-bytes').toString('base64');
  assert.equal(env.post({ action: 'admin.uploadImage', token: 'x', product_id: 'mac-ca', dataUrl: png }).code, 'AUTH');
  const { token } = env.post({ action: 'admin.login', password: 'secret' });
  const up = (extra) => env.post({ action: 'admin.uploadImage', token, product_id: 'mac-ca', dataUrl: png, ...extra });
  assert.equal(up({ dataUrl: 'data:text/html;base64,PGI+' }).ok, false);
  assert.equal(up({ dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }).ok, false);
  assert.equal(up({ product_id: 'khong-co' }).ok, false);
  const big = 'data:image/jpeg;base64,' + 'A'.repeat(4 * 1024 * 1024 + 8);
  assert.match(up({ dataUrl: big }).message, /3MB/);
  assert.equal(env.files.length, 0);

  const r = up();
  assert.equal(r.ok, true, r.message);
  assert.equal(r.image_url, 'https://lh3.googleusercontent.com/d/file1=w1200');
  assert.equal(env.files[0].blob.type, 'image/png');
  assert.match(env.files[0].blob.name, /^mac-ca-\d{8}-\d{4}\.png$/);
  assert.deepEqual(env.files[0].sharing, ['anyone', 'view']);
  assert.equal(env.props.get('IMAGE_FOLDER_ID'), 'f1');
  assert.equal(env.folders.length, 1);
  assert.equal(env.table('Products').find((p) => p.id === 'mac-ca').image_url, r.image_url);
  assert.equal(env.get({ action: 'catalog' }).products.find((p) => p.id === 'mac-ca').image_url, r.image_url);
  up();
  assert.equal(env.folders.length, 1, 'dùng lại thư mục đã lưu');
});

test('admin.syncImages: ghép ảnh trong thư mục Drive theo tên file', () => {
  const env = makeEnv();
  env.api.setup();
  env.props.set('ADMIN_PASSWORD', 'secret');
  env.props.set('IMAGE_FOLDER_ID', 'f1');
  const { token } = env.post({ action: 'admin.login', password: 'secret' });
  env.files.push(
    { id: 'a', name: 'Mac Ca.JPG', mime: 'image/jpeg', updated: 1 },
    { id: 'b', name: 'mac-ca-moi.png', mime: 'image/png', updated: 5 }, // mới hơn → được chọn
    { id: 'c', name: 'mix-5-hat.webp', mime: 'image/webp', updated: 1 },
    { id: 'd', name: 'hanh-nhan-bo.pdf', mime: 'application/pdf', updated: 1 },
    { id: 'e', name: 'anh-tet.jpg', mime: 'image/jpeg', updated: 1 },
  );
  const r = env.post({ action: 'admin.syncImages', token });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual([...r.updated].sort(), ['mac-ca', 'mix-5-hat']);
  assert.deepEqual([...r.unmatched], ['anh-tet.jpg']);
  const img = (id) => env.table('Products').find((p) => p.id === id).image_url;
  assert.equal(img('mac-ca'), 'https://lh3.googleusercontent.com/d/b=w1200');
  assert.equal(img('mix-5-hat'), 'https://lh3.googleusercontent.com/d/c=w1200');
  assert.equal(img('hanh-nhan-bo'), '');
  assert.deepEqual(env.files[1].sharing, ['anyone', 'view']);
  assert.equal(env.post({ action: 'admin.syncImages', token }).updated.length, 0, 'chạy lại không đổi gì');
});
