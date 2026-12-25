// Chạy Code.gs + Shared.gs trong một Google Sheet giả lập (bộ nhớ) để kiểm tra luồng server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
    getLastRow: () => data.length,
    getDataRange: () => ({ getValues: () => data.map((r) => [...r]) }),
    appendRow: (row) => data.push([...row]),
    getRange: (r, c, nr = 1, nc = 1) => chain({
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

function makeEnv() {
  const sheets = new Map();
  const mails = [];
  const cache = new Map();
  const ss = chain({
    getSheetByName: (n) => sheets.get(n) || null,
    insertSheet: (n) => { const s = makeSheet(n); sheets.set(n, s); return s; },
    getSheets: () => [...sheets.values()],
    getUrl: () => 'https://docs.google.com/spreadsheets/d/test',
  });
  const ctx = {
    console,
    SpreadsheetApp: chain({ getActive: () => ss, flush: () => {} }),
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) ?? null, put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType: () => ({ body: JSON.parse(s) }) }) },
    Utilities: {
      formatDate: (d, tz, fmt) => {
        const p = (n) => String(n).padStart(2, '0');
        if (fmt === 'yyMMdd') return String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate());
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      },
    },
    MailApp: { sendEmail: (m) => mails.push(m) },
    Session: { getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
  };
  vm.createContext(ctx);
  const code = ['Shared.gs', 'Code.gs'].map((f) => readFileSync(new URL(`../apps-script/${f}`, import.meta.url), 'utf8')).join('\n');
  // const/let ở top-level của vm không gắn vào ctx → chạy và xuất các hàm cần dùng
  vm.runInContext(code + '\n;globalThis.__api = { setup, doGet, doPost };', ctx);
  const api = ctx.__api;
  return {
    sheets, mails, api,
    get: (params) => api.doGet({ parameter: params }).body,
    post: (body) => api.doPost({ postData: { contents: JSON.stringify(body) } }).body,
  };
}

const customer = { name: 'Nguyễn Văn A', phone: '0912 345 678', province: 'Thành phố Hà Nội', ward: 'Phường Ba Đình', street: '12 Phố Huế', note: '' };

test('setup tạo 4 sheet với dữ liệu mẫu', () => {
  const env = makeEnv();
  env.api.setup();
  for (const n of ['Products', 'Vouchers', 'Orders', 'Settings']) assert.ok(env.sheets.get(n), n);
  assert.equal(env.sheets.get('Products').data.length, 13);
  assert.equal(env.sheets.get('Orders').data.length, 1, 'Orders chỉ có tiêu đề, không có dòng ô tick thừa');
});

test('catalog: chỉ sản phẩm đang bán, ẩn email chủ shop, có voucher công khai', () => {
  const env = makeEnv();
  env.api.setup();
  const c = env.get({ action: 'catalog' });
  assert.ok(c.ok);
  assert.equal(c.products.length, 12);
  assert.equal(c.settings.notify_email, undefined);
  assert.deepEqual(c.promos.map((p) => p.code).sort(), ['FREESHIP', 'GIAM30K']);
});

test('đặt đơn: server tự tính giá, ghi Sheet, tăng lượt voucher, gửi email, tra cứu được', () => {
  const env = makeEnv();
  env.api.setup();
  const res = env.post({
    action: 'placeOrder',
    customer,
    items: [{ id: 'dieu-rang-muoi', size: '250', qty: 2, price: 1 }, { id: 'mac-ca', size: '500', qty: 1 }], // "price" giả bị bỏ qua
    voucher: 'giam30k',
    payment: 'BANK',
    subtotal: 1, total: 1,
  });
  assert.ok(res.ok, res.message);
  const o = res.order;
  assert.equal(o.subtotal, 2 * 115000 + 180000);
  assert.equal(o.shipping, 30000);
  assert.equal(o.discount, 30000);
  assert.equal(o.total, 410000);
  assert.match(o.order_id, /^HN-\d{6}-001$/);

  const orders = env.sheets.get('Orders').data;
  assert.equal(orders.length, 2);
  const headers = orders[0];
  const row = Object.fromEntries(headers.map((h, i) => [h, orders[1][i]]));
  assert.equal(row.phone, "'0912345678");
  assert.equal(row.total, 410000);
  assert.equal(row.status, 'Mới');

  const v = env.sheets.get('Vouchers').data;
  const usedCol = v[0].indexOf('used_count');
  assert.equal(v.find((r) => r[0] === 'GIAM30K')[usedCol], 1);

  assert.equal(env.mails.length, 1);
  assert.match(env.mails[0].subject, /410\.000₫/);

  const second = env.post({ action: 'placeOrder', customer, items: [{ id: 'chia-uc', size: '250', qty: 1 }], payment: 'COD' });
  assert.match(second.order.order_id, /-002$/);

  const tr = env.get({ action: 'track', id: o.order_id.toLowerCase(), phone: '+84912345678' });
  assert.ok(tr.ok);
  assert.equal(tr.order.total, 410000);
  assert.equal(tr.order.items.length, 2);
  const wrong = env.get({ action: 'track', id: o.order_id, phone: '0999999999' });
  assert.equal(wrong.ok, false);
});

test('từ chối voucher sai / thiếu điều kiện, hết hàng, thông tin thiếu, bot', () => {
  const env = makeEnv();
  env.api.setup();
  const items = [{ id: 'chia-uc', size: '250', qty: 1 }];
  assert.equal(env.post({ action: 'placeOrder', customer, items, voucher: 'KHONGCO' }).code, 'VOUCHER');
  assert.equal(env.post({ action: 'placeOrder', customer, items, voucher: 'GIAM30K' }).code, 'VOUCHER');
  assert.equal(env.post({ action: 'placeOrder', customer, items, voucher: 'HETHAN' }).code, 'VOUCHER');
  assert.match(env.post({ action: 'placeOrder', customer, items: [{ id: 'de-cuoi', size: '500', qty: 1 }] }).message, /hết hàng/);
  assert.match(env.post({ action: 'placeOrder', customer: { ...customer, phone: '123' }, items }).message, /điện thoại/);
  assert.match(env.post({ action: 'placeOrder', customer: { ...customer, street: '' }, items }).message, /địa chỉ/);
  assert.equal(env.post({ action: 'placeOrder', customer, items, website: 'spam' }).ok, false);
  assert.equal(env.sheets.get('Orders').data.length, 1, 'không ghi đơn lỗi nào');

  const cv = env.post({ action: 'checkVoucher', code: 'FREESHIP', items: [{ id: 'dieu-rang-muoi', size: '500', qty: 2 }] });
  assert.ok(cv.ok);
  assert.equal(cv.voucher.type, 'FREESHIP');
});

test('trừ tồn kho khi ô stock có số; chặn công thức trong dữ liệu khách', () => {
  const env = makeEnv();
  env.api.setup();
  const p = env.sheets.get('Products').data;
  const col = p[0].indexOf('stock_250');
  const row = p.findIndex((r) => r[0] === 'granola');
  p[row][col] = 3;
  const res = env.post({ action: 'placeOrder', customer: { ...customer, name: '=HYPERLINK("x")' }, items: [{ id: 'granola', size: '250', qty: 2 }] });
  assert.ok(res.ok, res.message);
  assert.equal(p[row][col], 1);
  assert.match(env.post({ action: 'placeOrder', customer, items: [{ id: 'granola', size: '250', qty: 2 }] }).message, /chỉ còn 1/);
  const o = env.sheets.get('Orders').data;
  assert.equal(o[1][o[0].indexOf('name')], `'=HYPERLINK("x")`);
});
