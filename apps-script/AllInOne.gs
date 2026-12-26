/**
 * HAPPINUT — Backend chạy trên Google Apps Script, gắn vào Google Sheet quản lý.
 *
 * Project Apps Script chỉ cần 1 file: dán toàn bộ apps-script/AllInOne.gs (tự sinh bằng `npm run build:gs`).
 *   - Phần đầu (file này): nhận yêu cầu từ website/admin, đọc/ghi Sheet, gửi email.
 *   - Phần sau (Shared): hàm tính giá + dữ liệu mẫu, dùng chung với website.
 *
 * Lần đầu với Sheet trống: chạy setup(). Sheet đang dùng bản cũ: chạy migrateV1() (giữ nguyên dữ liệu).
 * Mật khẩu admin: Project Settings → Script properties → thêm ADMIN_PASSWORD.
 */

const SHEETS = {
  products: 'Products', vouchers: 'Vouchers', zones: 'Delivery_Zones', orders: 'Orders',
  items: 'Order_Items', stock: 'Stock_Transactions', settings: 'Settings',
};
const TZ = 'Asia/Ho_Chi_Minh';
const CACHE_KEY = 'catalog_v2';
const CACHE_SECONDS = 60;
const PRIVATE_SETTINGS = ['notify_email']; // không gửi ra website
const PRIVATE_PRODUCT_FIELDS = ['cost_per_kg', 'low_stock_g', 'reorder_g'];
const ADMIN_TOKEN_SECONDS = 6 * 3600;
const ADMIN_MAX_FAILS = 5;
const ADMIN_LOCK_SECONDS = 15 * 60;

const PRODUCT_HEADERS = ['id', 'name', 'category', 'price_250', 'price_500', 'sale_250', 'sale_500', 'image_url', 'short_desc', 'description', 'ingredients', 'nutrition', 'shelf_life', 'stock_g', 'low_stock_g', 'reorder_g', 'cost_per_kg', 'featured', 'combo_items', 'active', 'sort'];
const VOUCHER_HEADERS = ['code', 'type', 'value', 'max_discount', 'min_order', 'max_uses', 'used_count', 'start_date', 'end_date', 'active', 'auto', 'public', 'note'];
const ZONE_HEADERS = ['id', 'name', 'type', 'match', 'province', 'door_delivery', 'ship_fee', 'freeship_min', 'sort', 'active', 'note'];
const ORDER_HEADERS = ['order_id', 'created_at', 'name', 'phone', 'address', 'province', 'customer_type', 'building', 'tower', 'apartment', 'zone', 'note', 'items', 'subtotal', 'shipping', 'discount', 'voucher', 'total', 'cost', 'payment', 'status', 'paid', 'delivery_date', 'cancel_reason', 'history', 'request_id', 'items_json'];
const ITEM_HEADERS = ['order_id', 'created_at', 'product_id', 'name', 'size', 'qty', 'unit_price', 'line_total', 'grams', 'cost'];
const STOCK_HEADERS = ['time', 'product_id', 'product_name', 'type', 'grams', 'cost', 'order_id', 'note', 'stock_after'];
const STOCK_TYPES = ['NHAP', 'XUAT_DON', 'HOAN_DON', 'HONG', 'DIEU_CHINH'];
const STATUS_COLORS = { 'Chờ xác nhận': '#fff3cd', 'Đã xác nhận': '#dbeafe', 'Đã chuẩn bị': '#ede9fe', 'Đang giao': '#e0e7ff', 'Hoàn tất': '#dcfce7', 'Huỷ': '#f3f4f6' };

// ===================== Điểm vào =====================

function doGet(e) {
  return respond_(function () {
    const p = (e && e.parameter) || {};
    if (p.action === 'catalog') return getCatalog_();
    if (p.action === 'track') return trackOrder_(p.id, p.phone);
    return { ok: false, message: 'Yêu cầu không hợp lệ' };
  });
}

function doPost(e) {
  return respond_(function () {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.action === 'checkVoucher') return checkVoucher_(body);
    if (body.action === 'placeOrder') return placeOrder_(body);
    if (String(body.action || '').indexOf('admin.') === 0) return admin_(body);
    return { ok: false, message: 'Yêu cầu không hợp lệ' };
  });
}

/** Khi bạn sửa Sheet bằng tay: xoá cache để website thấy dữ liệu mới ngay. */
function onEdit() {
  CacheService.getScriptCache().remove(CACHE_KEY);
}

function respond_(fn) {
  let out;
  try {
    out = fn();
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    out = { ok: false, message: 'Máy chủ đang bận, vui lòng thử lại sau ít phút.' };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// ===================== Đọc / ghi Sheet =====================

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('Thiếu sheet "' + name + '". Hãy chạy hàm migrateV1() (hoặc setup() nếu Sheet trống).');
  return sh;
}

/** Đọc một sheet thành danh sách object theo dòng tiêu đề. Mỗi object có _row = số dòng trên Sheet. */
function readTable_(name, optional) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) {
    if (optional) return { sheet: null, headers: [], rows: [] };
    sheet_(name);
  }
  const values = sh.getDataRange().getValues();
  const headers = (values.shift() || []).map(function (h) { return String(h).trim(); });
  const rows = [];
  values.forEach(function (r, i) {
    if (r.every(function (c) { return c === '' || c === null || c === undefined; })) return;
    const o = { _row: i + 2 };
    headers.forEach(function (h, j) { if (h) o[h] = r[j] === undefined ? '' : r[j]; });
    rows.push(o);
  });
  return { sheet: sh, headers: headers, rows: rows };
}

function readSettings_() {
  const values = sheet_(SHEETS.settings).getDataRange().getValues();
  const s = {};
  values.slice(1).forEach(function (r) { if (String(r[0]).trim()) s[String(r[0]).trim()] = r[1]; });
  return s;
}

function setCell_(table, row, header, value) {
  const col = table.headers.indexOf(header) + 1;
  if (col > 0) table.sheet.getRange(row, col).setValue(value);
}

function appendRows_(table, objects) {
  if (!table.sheet || !objects.length) return;
  const rows = objects.map(function (o) { return table.headers.map(function (h) { return o[h] !== undefined ? o[h] : ''; }); });
  table.sheet.getRange(table.sheet.getLastRow() + 1, 1, rows.length, table.headers.length).setValues(rows);
}

function fmtDate_(x, pattern) {
  if (!hasValue(x)) return '';
  const d = x instanceof Date ? x : new Date(x);
  return isNaN(d) ? String(x) : Utilities.formatDate(d, TZ, pattern || 'yyyy-MM-dd');
}

function isoTime_(x) {
  if (x instanceof Date) return x.toISOString();
  return String(x || '');
}

function clean_(o) {
  const c = {};
  Object.keys(o).forEach(function (k) {
    if (k.charAt(0) === '_') return;
    c[k] = o[k] instanceof Date ? fmtDate_(o[k]) : o[k];
  });
  return c;
}

function findVoucher_(rows, code) {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return null;
  for (let i = 0; i < rows.length; i++) if (String(rows[i].code).trim().toUpperCase() === c) return rows[i];
  return null;
}

/** Chặn công thức (=, +, -, @) bị chèn vào Sheet và giới hạn độ dài. */
function safe_(s, max) {
  s = String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max || 200);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function cleanPhone_(x) {
  return normalizePhone(String(x == null ? '' : x).replace(/^'/, ''));
}

function clearCatalog_() {
  CacheService.getScriptCache().remove(CACHE_KEY);
}

// ===================== API website =====================

function publicVoucher_(v) {
  return { code: v.code, type: v.type, value: v.value, max_discount: v.max_discount, min_order: v.min_order, start_date: clean_(v).start_date, end_date: clean_(v).end_date, active: true, auto: isTrue(v.auto), note: v.note };
}

function getCatalog_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(CACHE_KEY);
  if (hit) return JSON.parse(hit);

  const settings = readSettings_();
  PRIVATE_SETTINGS.forEach(function (k) { delete settings[k]; });
  const products = readTable_(SHEETS.products).rows
    .filter(function (p) { return String(p.id).trim() && isOn(p.active); })
    .sort(function (a, b) { return (Number(a.sort) || 999) - (Number(b.sort) || 999); })
    .map(function (p) {
      const c = clean_(p);
      PRIVATE_PRODUCT_FIELDS.forEach(function (k) { delete c[k]; });
      return c;
    });
  const now = new Date();
  const live = readTable_(SHEETS.vouchers).rows.filter(function (v) {
    return validateVoucher(Object.assign({}, v, { min_order: 0 }), 0, now).ok;
  });
  const vouchers = live.filter(function (v) { return isTrue(v.auto); }).map(publicVoucher_);
  const promos = live.filter(function (v) { return isTrue(v.auto) || isOn(v.public); }).map(publicVoucher_);
  const zones = activeZones(readTable_(SHEETS.zones, true).rows).map(clean_);

  const out = { ok: true, settings: settings, products: products, vouchers: vouchers, promos: promos, zones: zones };
  try { cache.put(CACHE_KEY, JSON.stringify(out), CACHE_SECONDS); } catch (e) { /* quá 100KB thì bỏ qua cache */ }
  return out;
}

function totalsFor_(body, tables) {
  const codeVoucher = findVoucher_(tables.vouchers.rows, body.code || body.voucher);
  return computeTotals(body.items || [], tables.products.rows, {
    address: body.customer || body.address || null,
    zones: tables.zones.rows,
    vouchers: tables.vouchers.rows,
    code: body.code || body.voucher || '',
    codeVoucher: codeVoucher,
    settings: tables.settings,
    now: new Date(),
  });
}

function checkVoucher_(body) {
  const tables = {
    products: readTable_(SHEETS.products), vouchers: readTable_(SHEETS.vouchers),
    zones: readTable_(SHEETS.zones, true), settings: readSettings_(),
  };
  const t = totalsFor_(body, tables);
  if (!t.codeInfo || !t.codeInfo.ok) return { ok: false, message: t.codeInfo ? t.codeInfo.message : 'Vui lòng nhập mã' };
  const v = findVoucher_(tables.vouchers.rows, body.code);
  return { ok: true, voucher: publicVoucher_(v), message: t.codeInfo.message, applied: t.codeInfo.applied };
}

function nextOrderId_(orderRows) {
  const prefix = 'HN-' + Utilities.formatDate(new Date(), TZ, 'yyMMdd') + '-';
  let max = 0;
  orderRows.forEach(function (o) {
    const id = String(o.order_id);
    if (id.indexOf(prefix) === 0) max = Math.max(max, Number(id.slice(prefix.length)) || 0);
  });
  return prefix + ('00' + (max + 1)).slice(-3);
}

function parseItems_(row) {
  try { return JSON.parse(row.items_json || '[]'); } catch (e) { return []; }
}

function placeOrder_(body) {
  if (body.website) return { ok: false, message: 'Không gửi được đơn' }; // bẫy bot
  const c = body.customer;
  const err = validateCustomer(c);
  if (err) return { ok: false, message: err };
  if (!Array.isArray(body.items) || !body.items.length) return { ok: false, message: 'Giỏ hàng đang trống' };
  if (body.items.length > 30) return { ok: false, message: 'Đơn có quá nhiều dòng sản phẩm' };
  const requestId = String(body.request_id || '').replace(/[^\w-]/g, '').slice(0, 64);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, message: 'Hệ thống đang bận, vui lòng bấm Đặt hàng lại.' };
  let order;
  try {
    const orders = readTable_(SHEETS.orders);
    // Chống tạo đơn trùng khi khách bấm 2 lần / mạng chập chờn gửi lại
    if (requestId) {
      const dup = orders.rows.filter(function (r) { return String(r.request_id) === requestId; })[0];
      if (dup) return { ok: true, duplicate: true, order: publicOrder_(dup) };
    }
    const tables = {
      products: readTable_(SHEETS.products), vouchers: readTable_(SHEETS.vouchers),
      zones: readTable_(SHEETS.zones, true), settings: readSettings_(),
    };
    const t = totalsFor_(body, tables);
    if (t.errors.length) return { ok: false, message: t.errors.join('. ') };
    if (!t.items.length) return { ok: false, message: 'Giỏ hàng đang trống' };
    if (t.zoneError) return { ok: false, message: t.zoneError };
    if (t.codeInfo && !t.codeInfo.ok) return { ok: false, code: 'VOUCHER', message: t.codeInfo.message };

    const now = new Date();
    const byId = indexProducts(tables.products.rows);
    const building = isBuilding(c);
    const zoneRow = building ? resolveZone(c, tables.zones.rows, tables.settings) : null;
    const cust = {
      type: building ? 'BUILDING' : 'ADDRESS',
      building: building ? safe_(zoneRow.name, 80) : '',
      tower: building ? safe_(c.tower, 20) : '',
      apartment: building ? safe_(c.apartment, 20) : '',
      street: building ? '' : safe_(c.street, 150),
      ward: building ? '' : safe_(c.ward, 80),
      province: building ? safe_(zoneRow.province || 'Hà Nội', 80) : safe_(c.province, 80),
    };
    let cost = 0;
    t.items.forEach(function (i) {
      i.cost = Math.round(i.parts.reduce(function (s, part) {
        const p = byId[part.id];
        return s + (p ? (part.grams / 1000) * num(p.cost_per_kg) : 0);
      }, 0));
      cost += i.cost;
    });
    const phone = normalizePhone(c.phone);
    order = {
      order_id: nextOrderId_(orders.rows),
      created_at: now.toISOString(),
      name: safe_(c.name, 60),
      phone: phone,
      address: addressText(cust),
      province: cust.province,
      customer_type: cust.type,
      building: cust.building, tower: cust.tower, apartment: cust.apartment,
      zone: t.zone.name,
      door_delivery: t.zone.door_delivery,
      note: safe_(c.note, 300),
      items: t.items.map(function (i) { return { id: i.id, name: i.name, size: i.size, qty: i.qty, unit: i.unit, line: i.line, grams: i.grams, parts: i.parts }; }),
      subtotal: t.subtotal, shipping: t.shipping, discount: t.discount, voucher: t.voucher, total: t.total, savings: t.savings,
      payment: body.payment === 'BANK' ? 'BANK' : 'COD',
      status: 'Chờ xác nhận',
      paid: false,
      delivery_date: '',
    };

    const itemsText = t.items.map(function (i) { return i.name + ' ' + i.size + 'g × ' + i.qty; }).join('\n');
    const row = {
      order_id: order.order_id, created_at: now, name: order.name, phone: "'" + phone, address: order.address,
      province: order.province, customer_type: cust.type, building: cust.building, tower: cust.tower, apartment: cust.apartment,
      zone: order.zone, note: order.note, items: itemsText, subtotal: t.subtotal, shipping: t.shipping,
      discount: t.discount, voucher: order.voucher, total: t.total, cost: cost, payment: order.payment, status: order.status,
      paid: false, delivery_date: '', cancel_reason: '', history: fmtDate_(now, 'dd/MM HH:mm') + ' Khách đặt hàng',
      request_id: requestId, items_json: JSON.stringify(order.items),
    };
    orders.sheet.appendRow(orders.headers.map(function (h) { return row[h] !== undefined ? row[h] : ''; }));
    const paidCol = orders.headers.indexOf('paid') + 1;
    if (paidCol > 0) orders.sheet.getRange(orders.sheet.getLastRow(), paidCol).insertCheckboxes();

    appendRows_(readTable_(SHEETS.items, true), t.items.map(function (i) {
      return { order_id: order.order_id, created_at: now, product_id: i.id, name: i.name, size: i.size, qty: i.qty, unit_price: i.unit, line_total: i.line, grams: i.grams, cost: i.cost };
    }));

    // Trừ kho theo gram (giữ hàng ngay khi đặt); sản phẩm có ô stock_g trống = không theo dõi kho
    const need = {};
    t.items.forEach(function (i) { i.parts.forEach(function (part) { need[part.id] = (need[part.id] || 0) + part.grams; }); });
    const moves = [];
    Object.keys(need).forEach(function (id) {
      const p = byId[id];
      if (!p || stockGrams(p) === null) return;
      const after = stockGrams(p) - need[id];
      setCell_(tables.products, p._row, 'stock_g', after);
      moves.push({ time: now, product_id: id, product_name: p.name, type: 'XUAT_DON', grams: -need[id], cost: '', order_id: order.order_id, note: '', stock_after: after });
    });
    appendRows_(readTable_(SHEETS.stock, true), moves);

    // Tăng lượt dùng các voucher đã áp dụng
    t.appliedVouchers.forEach(function (code) {
      const v = findVoucher_(tables.vouchers.rows, code);
      if (v) setCell_(tables.vouchers, v._row, 'used_count', (Number(v.used_count) || 0) + 1);
    });
    SpreadsheetApp.flush();
    clearCatalog_();
  } finally {
    lock.releaseLock();
  }

  try { notifyNewOrder_(order); } catch (e) { console.error('Gửi email thất bại: ' + e); }
  return { ok: true, order: order };
}

/** Thông tin đơn trả cho khách (tra cứu). */
function publicOrder_(o) {
  return {
    order_id: o.order_id,
    created_at: isoTime_(o.created_at),
    name: o.name,
    phone: cleanPhone_(o.phone),
    address: o.address,
    zone: o.zone || '',
    note: o.note || '',
    items: parseItems_(o),
    subtotal: num(o.subtotal), shipping: num(o.shipping), discount: num(o.discount), voucher: o.voucher, total: num(o.total),
    payment: o.payment, status: normalizeStatus(o.status), paid: isTrue(o.paid),
    delivery_date: fmtDate_(o.delivery_date),
    cancel_reason: o.cancel_reason || '',
  };
}

function trackOrder_(id, phone) {
  const notFound = { ok: false, message: 'Không tìm thấy đơn hàng. Kiểm tra lại mã đơn và số điện thoại.' };
  id = String(id || '').trim().toUpperCase();
  if (!id || !phone) return notFound;
  const o = readTable_(SHEETS.orders).rows.filter(function (r) { return String(r.order_id).trim().toUpperCase() === id; })[0];
  if (!o || cleanPhone_(o.phone) !== normalizePhone(phone)) return notFound;
  return { ok: true, order: publicOrder_(o) };
}

function escHtml_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}

function notifyNewOrder_(o) {
  const to = String(readSettings_().notify_email || '').trim();
  if (!to) return;
  const rows = o.items.map(function (i) {
    return '<tr><td>' + escHtml_(i.name) + ' ' + i.size + 'g</td><td align="right">×' + i.qty + '</td><td align="right">' + formatMoney(i.line) + '</td></tr>';
  }).join('');
  const html =
    '<h2>Đơn mới ' + o.order_id + '</h2>' +
    '<p><b>' + escHtml_(o.name) + '</b> · ' + o.phone + '<br>' + escHtml_(o.address) + '<br>Vùng: ' + escHtml_(o.zone) +
    (o.note ? '<br><i>Ghi chú: ' + escHtml_(o.note) + '</i>' : '') + '</p>' +
    '<table cellpadding="4">' + rows + '</table>' +
    '<p>Tạm tính: ' + formatMoney(o.subtotal) + '<br>Ship: ' + formatMoney(o.shipping) +
    (o.discount ? '<br>Giảm (' + escHtml_(o.voucher) + '): −' + formatMoney(o.discount) : '') +
    '<br><b>Tổng: ' + formatMoney(o.total) + '</b> · ' + (o.payment === 'BANK' ? 'Chuyển khoản' : 'COD') + '</p>' +
    '<p><a href="' + SpreadsheetApp.getActive().getUrl() + '">Mở Sheet quản lý</a></p>';
  MailApp.sendEmail({ to: to, subject: '[Happinut] Đơn mới ' + o.order_id + ' – ' + formatMoney(o.total), htmlBody: html });
}

// ===================== Admin =====================

function digest_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8);
}

/** So sánh 2 chuỗi qua mã băm, thời gian không phụ thuộc vị trí ký tự sai. */
function sameSecret_(a, b) {
  const x = digest_(a);
  const y = digest_(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.min(x.length, y.length); i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function admin_(body) {
  if (body.action === 'admin.login') return adminLogin_(body.password);
  const cache = CacheService.getScriptCache();
  const token = String(body.token || '');
  if (!/^[a-f0-9]{64}$/.test(token) || !cache.get('admin_tok_' + token)) {
    return { ok: false, code: 'AUTH', message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.' };
  }
  switch (body.action) {
    case 'admin.logout': cache.remove('admin_tok_' + token); return { ok: true };
    case 'admin.data': return adminData_();
    case 'admin.updateOrder': return withLock_(function () { return updateOrder_(body); });
    case 'admin.saveProduct': return withLock_(function () { return saveProduct_(body.product || {}, Boolean(body.isNew)); });
    case 'admin.stockMove': return withLock_(function () { return stockMove_(body); });
    case 'admin.uploadImage': return withLock_(function () { return uploadImage_(body); });
    case 'admin.syncImages': return withLock_(syncDriveImages_);
    default: return { ok: false, message: 'Yêu cầu không hợp lệ' };
  }
}

function adminLogin_(password) {
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('admin_fails') || 0);
  if (fails >= ADMIN_MAX_FAILS) return { ok: false, message: 'Sai mật khẩu quá nhiều lần. Thử lại sau 15 phút.' };
  const real = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD');
  if (!real) return { ok: false, message: 'Chưa đặt mật khẩu admin. Vào Apps Script → Project Settings → Script properties → thêm ADMIN_PASSWORD.' };
  if (!password || !sameSecret_(password, real)) {
    cache.put('admin_fails', String(fails + 1), ADMIN_LOCK_SECONDS);
    return { ok: false, message: 'Sai mật khẩu' };
  }
  cache.remove('admin_fails');
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
  cache.put('admin_tok_' + token, '1', ADMIN_TOKEN_SECONDS);
  return { ok: true, token: token, expires_in: ADMIN_TOKEN_SECONDS };
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, message: 'Hệ thống đang bận, thử lại sau vài giây.' };
  try {
    const out = fn();
    SpreadsheetApp.flush();
    clearCatalog_();
    return out;
  } finally {
    lock.releaseLock();
  }
}

/** Đơn hàng dạng đầy đủ cho admin. */
function adminOrder_(o) {
  const p = publicOrder_(o);
  p.province = o.province || '';
  p.customer_type = o.customer_type || '';
  p.building = o.building || '';
  p.tower = String(o.tower || '');
  p.apartment = String(o.apartment || '');
  p.cost = num(o.cost);
  p.history = String(o.history || '');
  return p;
}

function adminData_() {
  const orders = readTable_(SHEETS.orders).rows.slice(-3000).map(adminOrder_).reverse();
  const products = readTable_(SHEETS.products).rows.filter(function (p) { return String(p.id).trim(); }).map(clean_);
  const stock = readTable_(SHEETS.stock, true).rows.slice(-500).reverse().map(function (r) {
    const c = clean_(r);
    c.time = isoTime_(r.time);
    return c;
  });
  return {
    ok: true,
    now: new Date().toISOString(),
    orders: orders,
    products: products,
    zones: readTable_(SHEETS.zones, true).rows.map(clean_),
    vouchers: readTable_(SHEETS.vouchers).rows.map(clean_),
    stock: stock,
    settings: readSettings_(),
  };
}

function findRow_(rows, key, value) {
  return rows.filter(function (r) { return String(r[key]).trim() === String(value).trim(); })[0] || null;
}

function updateOrder_(body) {
  const orders = readTable_(SHEETS.orders);
  const o = findRow_(orders.rows, 'order_id', body.order_id);
  if (!o) return { ok: false, message: 'Không tìm thấy đơn ' + body.order_id };
  const now = new Date();
  const log = [];
  const current = normalizeStatus(o.status);

  if (body.delivery_date !== undefined) {
    const d = String(body.delivery_date || '').trim();
    if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: false, message: 'Ngày giao không hợp lệ' };
    if (d !== fmtDate_(o.delivery_date)) {
      setCell_(orders, o._row, 'delivery_date', d);
      o.delivery_date = d;
      log.push('Ngày giao ' + (d ? d.split('-').reverse().join('/') : '(bỏ trống)'));
    }
  }

  const next = body.status ? normalizeStatus(body.status) : '';
  if (next && next !== current) {
    if ((NEXT_STATUSES[current] || []).indexOf(next) < 0) return { ok: false, message: 'Không thể chuyển đơn từ "' + current + '" sang "' + next + '"' };
    if (next === 'Đã xác nhận' && !hasValue(o.delivery_date)) {
      const lead = num(readSettings_().default_lead_days) || 1;
      o.delivery_date = fmtDate_(new Date(now.getTime() + lead * 86400000));
      setCell_(orders, o._row, 'delivery_date', o.delivery_date);
    }
    if (next === 'Hoàn tất') {
      // Ghi ngày giao thực tế (doanh thu được tính theo ngày này)
      o.delivery_date = fmtDate_(now);
      setCell_(orders, o._row, 'delivery_date', o.delivery_date);
    }
    if (next === 'Huỷ') {
      const reason = safe_(body.cancel_reason, 200);
      if (!reason) return { ok: false, message: 'Vui lòng nhập lý do huỷ' };
      setCell_(orders, o._row, 'cancel_reason', reason);
      o.cancel_reason = reason;
      restoreStock_(o.order_id, now);
      log.push('Huỷ: ' + reason);
    } else {
      log.push(next);
    }
    setCell_(orders, o._row, 'status', next);
    o.status = next;
  }

  if (body.paid !== undefined && Boolean(body.paid) !== isTrue(o.paid)) {
    setCell_(orders, o._row, 'paid', Boolean(body.paid));
    o.paid = Boolean(body.paid);
    log.push(body.paid ? 'Đã nhận tiền' : 'Bỏ đánh dấu đã nhận tiền');
  }

  if (log.length) {
    o.history = (o.history ? o.history + '\n' : '') + fmtDate_(now, 'dd/MM HH:mm') + ' ' + log.join(' · ');
    setCell_(orders, o._row, 'history', o.history);
  }
  return { ok: true, order: adminOrder_(o) };
}

/** Hoàn lại đúng số gram đã trừ khi đặt (theo các dòng XUAT_DON của đơn). */
function restoreStock_(orderId, now) {
  const stock = readTable_(SHEETS.stock, true);
  if (!stock.sheet) return;
  const back = {};
  stock.rows.forEach(function (r) {
    if (String(r.order_id) !== orderId) return;
    if (r.type === 'XUAT_DON' || r.type === 'HOAN_DON') back[r.product_id] = (back[r.product_id] || 0) - num(r.grams);
  });
  const products = readTable_(SHEETS.products);
  const moves = [];
  Object.keys(back).forEach(function (id) {
    const p = findRow_(products.rows, 'id', id);
    if (!p || back[id] <= 0 || stockGrams(p) === null) return; // đã tắt theo dõi kho
    const after = stockGrams(p) + back[id];
    setCell_(products, p._row, 'stock_g', after);
    moves.push({ time: now, product_id: id, product_name: p.name, type: 'HOAN_DON', grams: back[id], cost: '', order_id: orderId, note: 'Huỷ đơn', stock_after: after });
  });
  appendRows_(stock, moves);
}

const PRODUCT_TEXT = { name: 80, category: 40, image_url: 500, short_desc: 160, description: 2000, ingredients: 300, nutrition: 300, shelf_life: 80, combo_items: 300 };
const PRODUCT_NUM = ['price_250', 'price_500', 'sale_250', 'sale_500', 'low_stock_g', 'reorder_g', 'cost_per_kg', 'sort'];

function saveProduct_(input, isNew) {
  const id = String(input.id || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) return { ok: false, message: 'Mã sản phẩm chỉ gồm chữ thường không dấu, số và dấu gạch ngang (VD: hat-dieu-rang)' };
  if (!String(input.name || '').trim()) return { ok: false, message: 'Vui lòng nhập tên sản phẩm' };
  const url = String(input.image_url || '').trim();
  if (url && !/^https:\/\//.test(url)) return { ok: false, message: 'Link ảnh phải bắt đầu bằng https://' };
  const products = readTable_(SHEETS.products);
  const existing = findRow_(products.rows, 'id', id);
  if (isNew && existing) return { ok: false, message: 'Đã có sản phẩm mã "' + id + '"' };
  if (!isNew && !existing) return { ok: false, message: 'Không tìm thấy sản phẩm "' + id + '"' };

  const row = existing ? Object.assign({}, existing) : { id: id, stock_g: 0 };
  Object.keys(PRODUCT_TEXT).forEach(function (k) { if (input[k] !== undefined) row[k] = safe_(input[k], PRODUCT_TEXT[k]); });
  if (input.description !== undefined) row.description = String(input.description).slice(0, 2000).replace(/^[=+\-@]/, "'$&");
  PRODUCT_NUM.forEach(function (k) { if (input[k] !== undefined) row[k] = hasValue(input[k]) ? Math.max(0, num(input[k])) : ''; });
  ['featured', 'active'].forEach(function (k) { if (input[k] !== undefined) row[k] = Boolean(input[k]); });
  if (input.track_stock !== undefined) {
    if (!input.track_stock) row.stock_g = '';
    else if (!hasValue(row.stock_g)) row.stock_g = 0;
  }
  if (unitPrice(row, '250') <= 0 && unitPrice(row, '500') <= 0) return { ok: false, message: 'Cần nhập giá cho ít nhất 1 size' };

  const values = products.headers.map(function (h) { return row[h] !== undefined ? row[h] : ''; });
  if (existing) products.sheet.getRange(existing._row, 1, 1, products.headers.length).setValues([values]);
  else products.sheet.getRange(products.sheet.getLastRow() + 1, 1, 1, products.headers.length).setValues([values]);
  return { ok: true, product: clean_(row) };
}

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const IMAGE_FOLDER_NAME = 'Happinut – Ảnh sản phẩm';

/** Lưu ảnh sản phẩm vào Google Drive (ai có link đều xem được) và ghi image_url. */
function uploadImage_(body) {
  const products = readTable_(SHEETS.products);
  const p = findRow_(products.rows, 'id', body.product_id);
  if (!p) return { ok: false, message: 'Không tìm thấy sản phẩm' };
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(body.dataUrl || ''));
  if (!m) return { ok: false, message: 'Chỉ nhận ảnh JPEG, PNG hoặc WebP' };
  if (m[2].length * 0.75 > IMAGE_MAX_BYTES + 3) return { ok: false, message: 'Ảnh quá lớn (tối đa 3MB)' };
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > IMAGE_MAX_BYTES) return { ok: false, message: 'Ảnh quá lớn (tối đa 3MB)' };
  const name = p.id + '-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmm') + '.' + IMAGE_TYPES[m[1]];
  const file = imageFolder_().createFile(Utilities.newBlob(bytes, m[1], name));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const url = driveImageUrl_(file);
  setCell_(products, p._row, 'image_url', url);
  return { ok: true, image_url: url };
}

/**
 * Lấy ảnh từ thư mục Drive: file đặt tên theo mã sản phẩm (VD "mac-ca.jpg", "mac-ca-2.png")
 * được gắn vào sản phẩm đó. Nhiều ảnh cùng mã thì lấy ảnh sửa gần nhất.
 */
function syncDriveImages_() {
  const products = readTable_(SHEETS.products);
  const ids = products.rows.map(function (p) { return String(p.id); })
    .sort(function (a, b) { return b.length - a.length; }); // mã dài trước: "mix-5-hat" trước "mix"
  const best = {};
  const unmatched = [];
  const files = imageFolder_().getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (!IMAGE_TYPES[f.getMimeType()]) continue;
    const name = foldText(f.getName().replace(/\.[^.]+$/, '')).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const id = ids.filter(function (x) { return name === x || name.indexOf(x + '-') === 0; })[0];
    if (!id) { unmatched.push(f.getName()); continue; }
    const t = f.getLastUpdated().getTime();
    if (!best[id] || t > best[id].t) best[id] = { file: f, t: t };
  }
  const updated = [];
  Object.keys(best).forEach(function (id) {
    const file = best[id].file;
    const url = driveImageUrl_(file);
    const p = findRow_(products.rows, 'id', id);
    if (String(p.image_url) === url) return;
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    setCell_(products, p._row, 'image_url', url);
    updated.push(id);
  });
  return { ok: true, updated: updated, matched: Object.keys(best).length, unmatched: unmatched };
}

function driveImageUrl_(file) {
  return 'https://lh3.googleusercontent.com/d/' + file.getId() + '=w1200';
}

function imageFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('IMAGE_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* thư mục đã bị xoá → tạo lại */ }
  }
  const folder = DriveApp.createFolder(IMAGE_FOLDER_NAME);
  props.setProperty('IMAGE_FOLDER_ID', folder.getId());
  return folder;
}

function stockMove_(body) {
  const type = String(body.type || '').toUpperCase();
  if (['NHAP', 'HONG', 'DIEU_CHINH'].indexOf(type) < 0) return { ok: false, message: 'Loại phiếu kho không hợp lệ' };
  let grams = Math.round(num(body.grams));
  if (!grams || (type !== 'DIEU_CHINH' && grams < 0)) return { ok: false, message: 'Số gram không hợp lệ' };
  if (type === 'HONG') grams = -grams;
  const products = readTable_(SHEETS.products);
  const p = findRow_(products.rows, 'id', body.product_id);
  if (!p) return { ok: false, message: 'Không tìm thấy sản phẩm' };
  const before = stockGrams(p) || 0;
  const after = before + grams;
  if (after < 0) return { ok: false, message: 'Tồn kho chỉ còn ' + formatGrams(before) + ', không thể trừ ' + formatGrams(-grams) };
  const costTotal = hasValue(body.cost) ? Math.max(0, num(body.cost)) : '';
  setCell_(products, p._row, 'stock_g', after);
  if (type === 'NHAP' && costTotal !== '') {
    // Giá vốn bình quân gia quyền
    const oldValue = (Math.max(0, before) / 1000) * num(p.cost_per_kg);
    const perKg = Math.round((oldValue + costTotal) / (after / 1000));
    setCell_(products, p._row, 'cost_per_kg', perKg);
    p.cost_per_kg = perKg;
  }
  const stock = readTable_(SHEETS.stock);
  const move = { time: new Date(), product_id: p.id, product_name: p.name, type: type, grams: grams, cost: costTotal, order_id: '', note: safe_(body.note, 200), stock_after: after };
  appendRows_(stock, [move]);
  p.stock_g = after;
  const outMove = clean_(move);
  outMove.time = isoTime_(move.time);
  return { ok: true, product: clean_(p), move: outMove };
}

// ===================== Cài đặt & nâng cấp =====================

/** Sheet trống: tạo đủ 7 sheet kèm dữ liệu mẫu. Sheet đã có dữ liệu được giữ nguyên. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(TZ);
  makeSheet_(ss, SHEETS.products, PRODUCT_HEADERS, DEMO_PRODUCTS);
  makeSheet_(ss, SHEETS.vouchers, VOUCHER_HEADERS, DEMO_VOUCHERS);
  const settingsRows = Object.keys(DEMO_SETTINGS).map(function (k) { return { key: k, value: DEMO_SETTINGS[k] }; });
  settingsRows.push({ key: 'notify_email', value: Session.getActiveUser().getEmail() || '' });
  makeSheet_(ss, SHEETS.settings, ['key', 'value'], settingsRows);
  makeSheet_(ss, SHEETS.orders, ORDER_HEADERS, []);
  makeSheet_(ss, SHEETS.zones, ZONE_HEADERS, DEMO_ZONES);
  const def = ss.getSheetByName('Sheet1') || ss.getSheetByName('Trang tính1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  migrateV1();
  console.log('Đã tạo xong các sheet cho Happinut.');
}

/**
 * Nâng cấp Sheet bản cũ lên v1 mà không mất dữ liệu. Chạy lại nhiều lần vẫn an toàn.
 *  - Thêm cột mới, đổi tồn kho stock_250/stock_500 → stock_g (gram)
 *  - Thêm sheet Delivery_Zones, Order_Items, Stock_Transactions
 *  - Đổi trạng thái "Mới" → "Chờ xác nhận"
 */
function migrateV1() {
  const ss = SpreadsheetApp.getActive();
  const log = [];
  const settings = readSettings_();

  // --- Products ---
  const pSheet = sheet_(SHEETS.products);
  ensureColumns_(pSheet, PRODUCT_HEADERS, log);
  const products = readTable_(SHEETS.products);
  if (products.headers.indexOf('stock_250') >= 0 || products.headers.indexOf('stock_500') >= 0) {
    const unknown = [];
    products.rows.forEach(function (p) {
      if (hasValue(p.stock_g)) return;
      const a = p.stock_250;
      const b = p.stock_500;
      if (!hasValue(a) && !hasValue(b)) return; // cả 2 trống = không giới hạn
      if (hasValue(a) && hasValue(b)) setCell_(products, p._row, 'stock_g', num(a) * 250 + num(b) * 500);
      else unknown.push(p.id);
    });
    ['stock_250', 'stock_500'].forEach(function (h) {
      const col = products.headers.indexOf(h) + 1;
      if (col > 0) pSheet.getRange(1, col).setValue('old_' + h);
    });
    log.push('Đã đổi tồn kho sang gram (cột stock_g). Cột cũ được đổi tên thành old_stock_250/old_stock_500, xoá khi không cần nữa.');
    if (unknown.length) log.push('Cần nhập tay stock_g cho: ' + unknown.join(', ') + ' (chỉ 1 trong 2 size có số tồn).');
  }

  // --- Vouchers ---
  const vSheet = sheet_(SHEETS.vouchers);
  ensureColumns_(vSheet, VOUCHER_HEADERS, log);
  const vouchers = readTable_(SHEETS.vouchers);
  if (!findVoucher_(vouchers.rows, 'GIAM6')) {
    appendRows_(vouchers, [DEMO_VOUCHERS.filter(function (v) { return v.code === 'GIAM6'; })[0]]);
    log.push('Đã thêm voucher GIAM6 (tự động giảm 6% đơn từ 350k).');
  }

  // --- Delivery_Zones ---
  if (!ss.getSheetByName(SHEETS.zones)) {
    const zones = DEMO_ZONES.map(function (z) {
      const c = Object.assign({}, z);
      if (c.type === 'PROVINCE' && num(settings.freeship_threshold) > 0) c.freeship_min = num(settings.freeship_threshold);
      if (c.type === 'DEFAULT' && num(settings.ship_fee) > 0) c.ship_fee = num(settings.ship_fee);
      return c;
    });
    makeSheet_(ss, SHEETS.zones, ZONE_HEADERS, zones);
    log.push('Đã tạo sheet Delivery_Zones. Kiểm tra lại danh sách phường gần shop và phí ship.');
  }

  // --- Orders ---
  const oSheet = sheet_(SHEETS.orders);
  ensureColumns_(oSheet, ORDER_HEADERS, log);
  const orders = readTable_(SHEETS.orders);
  let renamed = 0;
  orders.rows.forEach(function (o) {
    if (String(o.status).trim() === 'Mới' || !hasValue(o.status)) { setCell_(orders, o._row, 'status', 'Chờ xác nhận'); renamed++; }
  });
  if (renamed) log.push('Đổi ' + renamed + ' đơn trạng thái "Mới" → "Chờ xác nhận".');

  // --- Sheet mới ---
  if (!ss.getSheetByName(SHEETS.items)) { makeSheet_(ss, SHEETS.items, ITEM_HEADERS, []); log.push('Đã tạo sheet Order_Items.'); }
  if (!ss.getSheetByName(SHEETS.stock)) { makeSheet_(ss, SHEETS.stock, STOCK_HEADERS, []); log.push('Đã tạo sheet Stock_Transactions.'); }

  // --- Settings ---
  if (!hasValue(settings.default_lead_days)) {
    const sh = sheet_(SHEETS.settings);
    sh.getRange(sh.getLastRow() + 1, 1, 1, 2).setValues([['default_lead_days', 1]]);
    log.push('Thêm Settings default_lead_days = 1.');
  }

  formatSheets_(ss);
  onEdit();
  console.log(log.length ? log.join('\n') : 'Sheet đã ở bản v1, không cần thay đổi.');
  return log;
}

function ensureColumns_(sh, wanted, log) {
  const headers = (sh.getDataRange().getValues()[0] || []).map(function (h) { return String(h).trim(); });
  const missing = wanted.filter(function (h) { return headers.indexOf(h) < 0; });
  if (!missing.length) return;
  sh.getRange(1, headers.length + 1, 1, missing.length).setValues([missing])
    .setFontWeight('bold').setBackground('#5a3a22').setFontColor('#fff8ee');
  log.push(sh.getName() + ': thêm cột ' + missing.join(', '));
}

function formatSheets_(ss) {
  const orders = ss.getSheetByName(SHEETS.orders);
  const oh = readTable_(SHEETS.orders).headers;
  const col = function (h) { return oh.indexOf(h) + 1; };
  orders.getRange(2, col('status'), 1000, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(ORDER_STATUSES, true).build());
  // (Không chèn ô tick sẵn cho 1000 dòng: ô tick chứa FALSE khiến appendRow ghi xuống dòng 1002.)
  orders.getRange(2, col('created_at'), 1000, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  orders.getRange(2, col('delivery_date'), 1000, 1).setNumberFormat('dd/MM/yyyy');
  ['subtotal', 'shipping', 'discount', 'total', 'cost'].forEach(function (h) {
    orders.getRange(2, col(h), 1000, 1).setNumberFormat('#,##0');
  });
  ['items_json', 'request_id'].forEach(function (h) { orders.hideColumns(col(h)); });
  orders.getRange(2, col('items'), 1000, 1).setWrap(true);
  orders.getRange(2, col('history'), 1000, 1).setWrap(true);
  const range = orders.getRange(2, 1, 1000, oh.length);
  const letter = columnLetter_(col('status'));
  orders.setConditionalFormatRules(Object.keys(STATUS_COLORS).map(function (s) {
    return SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=$' + letter + '2="' + s + '"').setBackground(STATUS_COLORS[s]).setRanges([range]).build();
  }));

  const vh = readTable_(SHEETS.vouchers).headers;
  const vSheet = ss.getSheetByName(SHEETS.vouchers);
  vSheet.getRange(2, vh.indexOf('type') + 1, 500, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(['PERCENT', 'FIXED', 'FREESHIP'], true).build());
  ['start_date', 'end_date'].forEach(function (h) { vSheet.getRange(2, vh.indexOf(h) + 1, 500, 1).setNumberFormat('yyyy-mm-dd'); });

  const zh = readTable_(SHEETS.zones).headers;
  ss.getSheetByName(SHEETS.zones).getRange(2, zh.indexOf('type') + 1, 200, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(['BUILDING', 'WARD', 'PROVINCE', 'DEFAULT'], true).build());
  const sh = readTable_(SHEETS.stock).headers;
  ss.getSheetByName(SHEETS.stock).getRange(2, sh.indexOf('time') + 1, 5000, 1).setNumberFormat('dd/MM/yyyy HH:mm');
}

function columnLetter_(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function makeSheet_(ss, name, headers, objects) {
  let sh = ss.getSheetByName(name);
  if (sh && sh.getLastRow() > 0) return sh; // đã có dữ liệu → giữ nguyên
  if (!sh) sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#5a3a22').setFontColor('#fff8ee');
  sh.setFrozenRows(1);
  if (objects.length) {
    sh.getRange(2, 1, objects.length, headers.length).setValues(objects.map(function (o) {
      return headers.map(function (h) { return o[h] === undefined ? '' : o[h]; });
    }));
  }
  sh.autoResizeColumns(1, headers.length);
  return sh;
}


// =====================================================================
// FILE TỰ SINH bằng `npm run build:gs` — ĐỪNG SỬA TRỰC TIẾP.
// Nguồn: src/pricing.js và src/demo-data.js
// =====================================================================

// Logic nghiệp vụ dùng chung cho website VÀ server (Apps Script).
// `npm run build:gs` chép file này sang apps-script/Shared.gs, nên web và server luôn tính giống nhau.
// Sửa ở đây rồi chạy lại lệnh đó, dán AllInOne.gs mới lên Apps Script.

const SIZES = ['250', '500'];
const MAX_QTY = 50;
const ORDER_STATUSES = ['Chờ xác nhận', 'Đã xác nhận', 'Đã chuẩn bị', 'Đang giao', 'Hoàn tất', 'Huỷ'];
/** Trạng thái được phép chuyển tới (admin). Huỷ và Hoàn tất là trạng thái cuối. */
const NEXT_STATUSES = {
  'Chờ xác nhận': ['Đã xác nhận', 'Huỷ'],
  'Đã xác nhận': ['Đã chuẩn bị', 'Đang giao', 'Huỷ'],
  'Đã chuẩn bị': ['Đang giao', 'Huỷ'],
  'Đang giao': ['Hoàn tất', 'Huỷ'],
  'Hoàn tất': [],
  'Huỷ': [],
};

function normalizeStatus(s) {
  const t = String(s ?? '').trim();
  if (!t || t === 'Mới') return 'Chờ xác nhận';
  if (t === 'Hủy') return 'Huỷ';
  return t;
}

function formatMoney(n) {
  // Không dùng Intl để chạy giống hệt trên Apps Script
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? '-' : '') + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '₫';
}

function formatGrams(g) {
  const v = Number(g) || 0;
  if (Math.abs(v) >= 1000) return (Math.round(v / 100) / 10).toString().replace('.', ',') + 'kg';
  return Math.round(v) + 'g';
}

/** Ô trống = bật. Chỉ FALSE / 0 / no / không mới là tắt. (Dùng cho active, public.) */
function isOn(x) {
  if (x === false || x === 0) return false;
  return !/^(false|0|no|không|khong)$/i.test(String(x ?? '').trim());
}

/** Phải ghi rõ TRUE / có / x mới là bật; ô trống = tắt. (Dùng cho auto, featured, door_delivery.) */
function isTrue(x) {
  if (x === true) return true;
  return /^(true|1|yes|có|co|x)$/i.test(String(x ?? '').trim());
}

function num(x) {
  if (typeof x === 'number') return Number.isFinite(x) ? x : 0;
  const n = Number(String(x ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function hasValue(x) {
  return x !== undefined && x !== null && String(x).trim() !== '';
}

/** Bỏ dấu, chữ thường, gộp khoảng trắng: "Hà  Nội" → "ha noi". */
function foldText(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

function bareWard(s) {
  return foldText(s).replace(/^(phuong|xa|dac khu|thi tran) /, '');
}

function splitList(s) {
  return String(s ?? '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
}

// ===================== Sản phẩm & tồn kho =====================

/** Giá 1 gói theo size: dùng giá sale nếu có và nhỏ hơn giá gốc. */
function unitPrice(p, size) {
  const base = num(p['price_' + size]);
  const sale = num(p['sale_' + size]);
  return sale > 0 && sale < base ? sale : base;
}

/** Tồn kho (gram); null = không giới hạn (ô trống). */
function stockGrams(p) {
  return hasValue(p?.stock_g) ? num(p.stock_g) : null;
}

/** Thành phần combo: "dieu:200, macca:150" → [{id:'dieu', grams:200}, …]. Sản phẩm thường → []. */
function parseCombo(p) {
  return splitList(p?.combo_items).map((part) => {
    const [id, g] = part.split(':').map((x) => x.trim());
    return { id, grams: num(g) };
  }).filter((x) => x.id && x.grams > 0);
}

/** Số gram cần trừ kho cho 1 gói, theo từng sản phẩm gốc. */
function packParts(p, size) {
  const combo = parseCombo(p);
  return combo.length ? combo : [{ id: String(p.id), grams: Number(size) }];
}

/**
 * Còn bán được tối đa bao nhiêu gói (null = không giới hạn).
 * used: số gram đã dùng cho các dòng khác trong giỏ { productId: grams }.
 */
function availablePacks(p, size, byId, used) {
  let max = null;
  for (const part of packParts(p, size)) {
    const prod = byId[part.id];
    const st = prod ? stockGrams(prod) : null;
    if (st === null) continue;
    const m = Math.max(0, Math.floor((st - ((used && used[part.id]) || 0)) / part.grams));
    max = max === null ? m : Math.min(max, m);
  }
  return max;
}

function indexProducts(products) {
  const byId = {};
  for (const p of products || []) byId[String(p.id)] = p;
  return byId;
}

// ===================== Khách hàng & địa chỉ =====================

function normalizePhone(raw) {
  let s = String(raw ?? '').replace(/[^\d+]/g, '');
  if (s.startsWith('+84')) s = '0' + s.slice(3);
  else if (s.startsWith('84') && s.length === 11) s = '0' + s.slice(2);
  else if (s.length === 9 && !s.startsWith('0')) s = '0' + s; // Sheet hay làm mất số 0 đầu
  return s;
}

function isValidPhone(raw) {
  return /^0(3|5|7|8|9)\d{8}$/.test(normalizePhone(raw));
}

function isBuilding(c) {
  return String(c?.type || '').toUpperCase() === 'BUILDING';
}

/** Trả về '' nếu hợp lệ, hoặc câu báo lỗi. */
function validateCustomer(c) {
  if (!c) return 'Thiếu thông tin người nhận';
  if (!String(c.name || '').trim()) return 'Vui lòng nhập họ tên';
  if (!isValidPhone(c.phone)) return 'Số điện thoại không hợp lệ';
  const filled = (k) => String(c[k] || '').trim();
  if (isBuilding(c)) {
    if (!filled('building')) return 'Vui lòng chọn chung cư';
    if (!filled('tower') || !filled('apartment')) return 'Vui lòng nhập tòa và số căn hộ';
  } else if (!filled('province') || !filled('ward') || !filled('street')) {
    return 'Vui lòng nhập đủ địa chỉ giao hàng';
  }
  return '';
}

function addressText(c) {
  const t = (k) => String(c?.[k] || '').trim();
  if (isBuilding(c)) return `Căn ${t('apartment')}, Tòa ${t('tower')}, ${t('building')}`;
  return [t('street'), t('ward'), t('province')].filter(Boolean).join(', ');
}

// ===================== Vùng giao hàng =====================

function zoneType(z) {
  return String(z?.type || '').trim().toUpperCase();
}

function activeZones(zones) {
  return (zones || []).filter((z) => hasValue(z.id) && isOn(z.active))
    .slice().sort((a, b) => (num(a.sort) || 999) - (num(b.sort) || 999));
}

function buildingZones(zones) {
  return activeZones(zones).filter((z) => zoneType(z) === 'BUILDING');
}

/**
 * Xác định vùng giao cho địa chỉ khách. Thứ tự: chung cư → phường gần → tỉnh → mặc định.
 * Trả về null nếu chưa có địa chỉ hoặc chung cư không có trong danh sách.
 */
function resolveZone(address, zones, settings) {
  if (!address) return null;
  const list = activeZones(zones);
  if (isBuilding(address)) {
    const b = foldText(address.building);
    if (!b) return null;
    return list.find((z) => zoneType(z) === 'BUILDING' && (foldText(z.name) === b || foldText(z.id) === b)) || null;
  }
  const prov = foldText(address.province);
  const ward = bareWard(address.ward);
  if (!prov) return null;
  const inProv = (names) => splitList(names).some((pv) => prov.includes(foldText(pv)));
  const byWard = list.find((z) => zoneType(z) === 'WARD' && ward &&
    (!hasValue(z.province) || inProv(z.province)) && splitList(z.match).some((w) => bareWard(w) === ward));
  if (byWard) return byWard;
  const byProv = list.find((z) => zoneType(z) === 'PROVINCE' && inProv(z.match));
  if (byProv) return byProv;
  const def = list.find((z) => zoneType(z) === 'DEFAULT');
  if (def) return def;
  // Sheet chưa có Delivery_Zones: dùng phí ship chung trong Settings
  return { id: '', name: 'Giao hàng tiêu chuẩn', type: 'DEFAULT', ship_fee: num(settings?.ship_fee), freeship_min: num(settings?.freeship_threshold), door_delivery: false };
}

// ===================== Voucher =====================

function voucherType(v) {
  return String(v?.type || '').trim().toUpperCase();
}

function toDate(x, endOfDay) {
  if (!hasValue(x)) return null;
  let d;
  if (x instanceof Date) d = new Date(x.getTime());
  else if (/^\d{4}-\d{2}-\d{2}$/.test(String(x).trim())) d = new Date(String(x).trim() + 'T00:00:00');
  else d = new Date(x);
  if (isNaN(d)) return null;
  if (endOfDay) d.setHours(23, 59, 59, 999);
  else d.setHours(0, 0, 0, 0);
  return d;
}

/** Kiểm tra voucher. Trả về { ok, message }. */
function validateVoucher(v, subtotal, now = new Date()) {
  if (!v) return { ok: false, message: 'Mã giảm giá không tồn tại' };
  if (!isOn(v.active)) return { ok: false, message: 'Mã này đã ngừng áp dụng' };
  const start = toDate(v.start_date, false);
  const end = toDate(v.end_date, true);
  if (start && now < start) return { ok: false, message: 'Mã này chưa đến thời gian áp dụng' };
  if (end && now > end) return { ok: false, message: 'Mã này đã hết hạn' };
  const maxUses = num(v.max_uses);
  if (maxUses > 0 && num(v.used_count) >= maxUses) return { ok: false, message: 'Mã này đã hết lượt sử dụng' };
  const type = voucherType(v);
  const valid = type === 'FIXED' || type === 'FREESHIP' || (type === 'PERCENT' && num(v.value) > 0 && num(v.value) <= 100);
  if (!valid) return { ok: false, message: 'Mã giảm giá không hợp lệ' };
  const minOrder = num(v.min_order);
  if (subtotal < minOrder) {
    return { ok: false, short: true, message: `Đơn từ ${formatMoney(minOrder)} mới dùng được mã này (còn thiếu ${formatMoney(minOrder - subtotal)})` };
  }
  return { ok: true, message: '' };
}

/** Số tiền giảm trên tiền hàng. PERCENT làm tròn xuống 1.000₫ và không vượt max_discount. */
function voucherDiscount(v, subtotal) {
  const type = voucherType(v);
  let d = 0;
  if (type === 'FIXED') d = num(v.value);
  if (type === 'PERCENT') {
    d = Math.floor((subtotal * num(v.value)) / 100 / 1000) * 1000;
    if (num(v.max_discount) > 0) d = Math.min(d, num(v.max_discount));
  }
  return Math.max(0, Math.min(d, subtotal));
}

function voucherLabel(v) {
  const type = voucherType(v);
  if (type === 'FREESHIP') return 'miễn phí ship';
  if (type === 'PERCENT') return `giảm ${num(v.value)}%` + (num(v.max_discount) > 0 ? ` (tối đa ${formatMoney(v.max_discount)})` : '');
  return `giảm ${formatMoney(v.value)}`;
}

// ===================== Tính tiền đơn =====================

/**
 * Tính tiền một đơn.
 * lines: [{ id, size, qty }]
 * products: các dòng sheet Products
 * opts: {
 *   address   — thông tin giao hàng (để xác định vùng & phí ship); bỏ trống = chưa biết phí ship
 *   zones     — các dòng sheet Delivery_Zones
 *   vouchers  — danh sách voucher; chỉ những mã có auto = TRUE được tự áp dụng
 *   code      — mã khách nhập (nếu có), codeVoucher — dòng voucher của mã đó (null nếu không có)
 *   settings, now
 * }
 */
function computeTotals(lines, products, opts = {}) {
  const now = opts.now || new Date();
  const byId = indexProducts(products);

  const items = [];
  const errors = [];
  const used = {};
  for (const line of lines || []) {
    const p = byId[String(line.id)];
    const size = String(line.size);
    const qty = Math.floor(num(line.qty));
    if (!p || !isOn(p.active)) { errors.push('Có sản phẩm trong giỏ không còn bán'); continue; }
    if (!SIZES.includes(size)) { errors.push(`${p.name}: size không hợp lệ`); continue; }
    if (qty < 1 || qty > MAX_QTY) { errors.push(`${p.name} ${size}g: số lượng phải từ 1 đến ${MAX_QTY}`); continue; }
    const unit = unitPrice(p, size);
    if (unit <= 0) { errors.push(`${p.name} ${size}g hiện không bán`); continue; }
    const avail = availablePacks(p, size, byId, used);
    if (avail !== null && avail < qty) {
      errors.push(avail <= 0 ? `${p.name} ${size}g đã hết hàng` : `${p.name} ${size}g chỉ còn ${avail} gói`);
      continue;
    }
    const parts = packParts(p, size).map((x) => ({ id: x.id, grams: x.grams * qty }));
    parts.forEach((x) => { used[x.id] = (used[x.id] || 0) + x.grams; });
    items.push({ id: String(p.id), name: p.name, size, qty, unit, line: unit * qty, grams: parts.reduce((s, x) => s + x.grams, 0), parts });
  }
  const subtotal = items.reduce((s, i) => s + i.line, 0);

  // --- Vùng giao & phí ship ---
  const zone = resolveZone(opts.address, opts.zones, opts.settings);
  const zoneError = opts.address && !zone ? 'Chung cư này chưa có trong danh sách giao hàng' : '';
  const shipFee = zone ? num(zone.ship_fee) : 0;
  const freeMin = zone ? num(zone.freeship_min) : 0;
  const zoneFree = freeMin > 0 && subtotal >= freeMin;
  let shipping = !zone || subtotal === 0 || zoneFree ? 0 : shipFee;

  // --- Voucher: tự áp mã auto + mã khách nhập, chọn mức giảm tốt nhất ---
  const discountCands = [];
  const freeshipCands = [];
  const consider = (v, source) => {
    if (!validateVoucher(v, subtotal, now).ok) return;
    const c = { v, source, code: String(v.code || '').trim().toUpperCase() };
    if (voucherType(v) === 'FREESHIP') freeshipCands.push(c);
    else discountCands.push({ ...c, amount: voucherDiscount(v, subtotal) });
  };
  const code = String(opts.code || '').trim().toUpperCase();
  let codeInfo = null;
  if (code) {
    const chk = opts.codeVoucher ? validateVoucher(opts.codeVoucher, subtotal, now) : { ok: false, message: 'Mã giảm giá không tồn tại' };
    codeInfo = { code, ok: chk.ok, applied: false, message: chk.message };
  }
  if (subtotal > 0) {
    for (const v of opts.vouchers || []) {
      if (isTrue(v.auto) && String(v.code || '').trim().toUpperCase() !== code) consider(v, 'auto');
    }
    if (codeInfo?.ok) consider(opts.codeVoucher, 'code');
  }

  let best = null;
  for (const c of discountCands) {
    if (c.amount <= 0) continue;
    if (!best || c.amount > best.amount || (c.amount === best.amount && c.source === 'code')) best = c;
  }
  const discount = best ? best.amount : 0;
  let freeshipBy = null;
  if (shipping > 0 && freeshipCands.length) {
    freeshipBy = freeshipCands.find((c) => c.source === 'code') || freeshipCands[0];
    shipping = 0;
  }
  if (codeInfo?.ok) {
    codeInfo.applied = (best && best.source === 'code') || (freeshipBy && freeshipBy.source === 'code') || false;
    if (!codeInfo.applied) {
      codeInfo.message = voucherType(opts.codeVoucher) === 'FREESHIP'
        ? (subtotal > 0 ? 'Đơn đã được miễn phí ship sẵn' : '')
        : `Đơn đang dùng ưu đãi tốt hơn${best ? ' (' + voucherLabel(best.v) + ')' : ''}`;
    }
  }

  // Gợi ý "mua thêm X để được …" từ voucher auto chưa đủ điều kiện
  let nextOffer = null;
  if (subtotal > 0) {
    for (const v of opts.vouchers || []) {
      if (!isTrue(v.auto) || voucherType(v) === 'FREESHIP') continue;
      const need = num(v.min_order) - subtotal;
      if (need <= 0 || !validateVoucher(v, num(v.min_order), now).ok) continue;
      if (voucherDiscount(v, num(v.min_order)) <= discount) continue;
      if (!nextOffer || need < nextOffer.remaining) nextOffer = { remaining: need, label: voucherLabel(v) };
    }
  }

  const applied = [best?.code, freeshipBy?.code].filter(Boolean);
  const shippingSaved = zone && subtotal > 0 ? shipFee - shipping : 0;
  return {
    items,
    errors,
    subtotal,
    zone: zone ? { id: String(zone.id || ''), name: zone.name, type: zoneType(zone), door_delivery: isTrue(zone.door_delivery) } : null,
    zoneError,
    shippingKnown: Boolean(zone),
    shipFee,
    shipping,
    shippingSaved,
    freeshipRemaining: zone && !zoneFree && freeMin > 0 && shipping > 0 ? freeMin - subtotal : null,
    discount,
    discountVoucher: best ? { code: best.code, type: voucherType(best.v), label: voucherLabel(best.v), auto: best.source === 'auto' } : null,
    freeshipVoucher: freeshipBy ? freeshipBy.code : null,
    appliedVouchers: applied,
    voucher: applied.join('+'),
    codeInfo,
    nextOffer,
    savings: discount + shippingSaved,
    total: subtotal - discount + shipping,
  };
}

// Dữ liệu mẫu dùng cho chế độ DEMO (khi chưa nối Google Sheet).
// Hàm setup() trong apps-script/Code.gs tạo đúng dữ liệu này trên Sheet thật.

const DEMO_SETTINGS = {
  shop_name: 'Happinut',
  slogan: 'Hạt ngon mỗi ngày, vui khoẻ mỗi nhà',
  hotline: '0900 000 000',
  zalo: '0900000000',
  messenger: '',
  ship_fee: 30000, // chỉ dùng khi sheet Delivery_Zones trống
  default_lead_days: 1,
  bank_id: 'VCB',
  account_no: '0000000000',
  account_name: 'HAPPINUT',
};

const DEMO_PRODUCTS = [
  { id: 'dieu-rang-muoi', name: 'Hạt điều rang muối', category: 'Hạt điều', price_250: 115000, price_500: 220000, sale_250: '', sale_500: 199000, image_url: '', short_desc: 'Điều Bình Phước loại A, rang củi giòn thơm', description: 'Hạt điều Bình Phước tuyển chọn loại A (W320), rang củi theo cách truyền thống với chút muối biển, giữ nguyên lớp vỏ lụa mỏng. Giòn, béo, mặn nhẹ — ăn vặt hay đãi khách đều hợp.', ingredients: 'Hạt điều, muối biển', nutrition: '~ 580 kcal / 100g · Đạm 18g · Chất béo tốt 46g', shelf_life: '6 tháng kể từ ngày sản xuất', stock_g: 8000, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 280000, featured: true, combo_items: '', active: true, sort: 1 },
  { id: 'dieu-toi-ot', name: 'Hạt điều tỏi ớt', category: 'Hạt điều', price_250: 125000, price_500: 240000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Cay nhẹ, thơm tỏi phi — vị "gây nghiện"', description: 'Hạt điều rang tỏi phi và ớt sấy, cay vừa phải, thơm lừng. Món nhâm nhi được yêu thích nhất ở Happinut.', ingredients: 'Hạt điều, tỏi, ớt, muối, dầu thực vật', nutrition: '~ 585 kcal / 100g', shelf_life: '4 tháng kể từ ngày sản xuất', stock_g: 4000, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 290000, featured: true, combo_items: '', active: true, sort: 2 },
  { id: 'mac-ca', name: 'Hạt mắc ca nứt vỏ', category: 'Mắc ca', price_250: 95000, price_500: 180000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Mắc ca Đắk Lắk, sấy nứt sẵn, kèm dụng cụ tách', description: 'Mắc ca Tây Nguyên sấy chín, vỏ nứt sẵn, chỉ cần một xoay là tách. Nhân béo ngậy, thơm sữa.', ingredients: 'Hạt mắc ca', nutrition: '~ 718 kcal / 100g · Omega-7, chất xơ', shelf_life: '6 tháng', stock_g: 600, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 240000, featured: true, combo_items: '', active: true, sort: 3 },
  { id: 'oc-cho-my', name: 'Hạt óc chó Mỹ', category: 'Óc chó', price_250: 105000, price_500: 200000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Óc chó vàng nhập khẩu, giàu Omega-3', description: 'Óc chó vàng nhập khẩu từ California, sấy nguyên vỏ, nhân sáng màu, không đắng.', ingredients: 'Hạt óc chó', nutrition: '~ 654 kcal / 100g · Omega-3 (ALA)', shelf_life: '6 tháng', stock_g: 3000, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 260000, featured: '', combo_items: '', active: true, sort: 4 },
  { id: 'hanh-nhan-bo', name: 'Hạnh nhân rang bơ', category: 'Hạnh nhân', price_250: 99000, price_500: 189000, sale_250: 89000, sale_500: '', image_url: '', short_desc: 'Hạnh nhân Úc rang bơ, giòn ngọt nhẹ', description: 'Hạnh nhân Úc rang bơ lạt, thơm béo, giòn tan, hợp cho trẻ nhỏ và người lớn tuổi.', ingredients: 'Hạnh nhân, bơ lạt', nutrition: '~ 600 kcal / 100g · Vitamin E', shelf_life: '5 tháng', stock_g: 2500, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 250000, featured: '', combo_items: '', active: true, sort: 5 },
  { id: 'de-cuoi', name: 'Hạt dẻ cười', category: 'Hạt dẻ cười', price_250: 135000, price_500: 260000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Dẻ cười Mỹ, hạt to, nứt miệng tự nhiên', description: 'Dẻ cười nhập khẩu Mỹ, rang muối nhẹ, hạt to và nứt miệng tự nhiên, nhân xanh đẹp.', ingredients: 'Hạt dẻ cười, muối', nutrition: '~ 560 kcal / 100g', shelf_life: '6 tháng', stock_g: 0, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 380000, featured: '', combo_items: '', active: true, sort: 6 },
  { id: 'bi-xanh', name: 'Hạt bí xanh tách vỏ', category: 'Hạt nhỏ', price_250: 65000, price_500: 120000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Bí xanh Ấn Độ, giàu kẽm & magie', description: 'Nhân hạt bí xanh sấy giòn, rắc lên salad, sữa chua hoặc ăn trực tiếp.', ingredients: 'Hạt bí xanh', nutrition: '~ 560 kcal / 100g · Kẽm, Magie', shelf_life: '6 tháng', stock_g: 2000, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 150000, featured: '', combo_items: '', active: true, sort: 7 },
  { id: 'huong-duong-dua', name: 'Hạt hướng dương vị dừa', category: 'Hạt nhỏ', price_250: 35000, price_500: 65000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Món cắn hạt ngày Tết, thơm vị dừa', description: 'Hướng dương hạt to, tẩm vị dừa thơm, cắn giòn — món không thể thiếu khi quây quần.', ingredients: 'Hạt hướng dương, hương dừa, muối', nutrition: '~ 580 kcal / 100g', shelf_life: '6 tháng', stock_g: 5000, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 60000, featured: '', combo_items: '', active: true, sort: 8 },
  { id: 'granola', name: 'Granola siêu hạt', category: 'Granola', price_250: 89000, price_500: 165000, sale_250: '', sale_500: 149000, image_url: '', short_desc: '70% hạt & quả sấy, ít ngọt, mật ong', description: 'Yến mạch nướng cùng điều, hạnh nhân, óc chó, bí xanh, nho khô và mật ong. Ăn sáng với sữa chua hoặc sữa hạt.', ingredients: 'Yến mạch, hạt điều, hạnh nhân, óc chó, hạt bí, nho khô, mật ong', nutrition: '~ 470 kcal / 100g', shelf_life: '3 tháng', stock_g: 3000, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 180000, featured: true, combo_items: '', active: true, sort: 9 },
  { id: 'mix-5-hat', name: 'Mix 5 loại hạt dinh dưỡng', category: 'Hạt mix', price_250: 110000, price_500: 210000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Điều, mắc ca, óc chó, hạnh nhân, nho khô', description: 'Hỗn hợp 5 loại hạt và quả sấy đã cân đối, tiện mang đi làm, ăn giữa giờ.', ingredients: 'Hạt điều, mắc ca, óc chó, hạnh nhân, nho khô', nutrition: '~ 560 kcal / 100g', shelf_life: '4 tháng', stock_g: 2500, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 270000, featured: '', combo_items: '', active: true, sort: 10 },
  { id: 'mix-ba-bau', name: 'Mix hạt cho mẹ bầu', category: 'Hạt mix', price_250: 129000, price_500: 245000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Óc chó, hạnh nhân, mắc ca — không muối, không đường', description: 'Hạt sấy mộc, không tẩm ướp, tỉ lệ óc chó cao giàu DHA thực vật — gợi ý cho mẹ bầu và mẹ sau sinh.', ingredients: 'Óc chó, hạnh nhân, mắc ca, hạt bí', nutrition: '~ 640 kcal / 100g', shelf_life: '4 tháng', stock_g: 1500, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 300000, featured: '', combo_items: '', active: true, sort: 11 },
  { id: 'combo-van-phong', name: 'Combo văn phòng 3 vị', category: 'Combo', price_250: '', price_500: 199000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Điều, mắc ca, óc chó — 500g, rẻ hơn mua lẻ', description: 'Combo 3 loại hạt được yêu thích: 200g điều rang muối, 150g mắc ca, 150g óc chó. Tiện chia túi nhỏ mang đi làm.', ingredients: 'Hạt điều, mắc ca, óc chó', nutrition: '', shelf_life: '4 tháng', stock_g: '', low_stock_g: '', reorder_g: '', cost_per_kg: '', featured: true, combo_items: 'dieu-rang-muoi:200, mac-ca:150, oc-cho-my:150', active: true, sort: 13 },
  { id: 'chia-uc', name: 'Hạt chia Úc', category: 'Hạt nhỏ', price_250: 55000, price_500: 100000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Chia đen Úc, ngâm nở nhanh, giàu chất xơ', description: 'Hạt chia đen nhập khẩu Úc, sạch, nở đều. Pha nước, làm pudding hoặc rắc lên sinh tố.', ingredients: 'Hạt chia', nutrition: '~ 486 kcal / 100g · Chất xơ 34g', shelf_life: '12 tháng', stock_g: '', low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 120000, featured: '', combo_items: '', active: true, sort: 12 },
];

// auto = TRUE: tự áp dụng, khách không cần nhập mã. public = hiện trên thanh khuyến mãi.
const DEMO_VOUCHERS = [
  { code: 'GIAM6', type: 'PERCENT', value: 6, max_discount: '', min_order: 350000, max_uses: '', used_count: 0, start_date: '', end_date: '', active: true, auto: true, public: true, note: 'Tự động giảm 6% cho đơn từ 350k' },
  { code: 'GIAM30K', type: 'FIXED', value: 30000, max_discount: '', min_order: 300000, max_uses: 100, used_count: 0, start_date: '', end_date: '', active: true, auto: '', public: true, note: 'Giảm 30k cho đơn từ 300k' },
  { code: 'FREESHIP', type: 'FREESHIP', value: '', max_discount: '', min_order: 200000, max_uses: '', used_count: 0, start_date: '', end_date: '', active: true, auto: '', public: false, note: 'Mã tặng khách quen: miễn phí ship đơn từ 200k' },
  { code: 'TET2027', type: 'FIXED', value: 50000, max_discount: '', min_order: 500000, max_uses: 200, used_count: 0, start_date: '2027-01-15', end_date: '2027-02-15', active: true, auto: '', public: false, note: 'Giảm 50k mùa Tết' },
  { code: 'HETHAN', type: 'FIXED', value: 20000, max_discount: '', min_order: 0, max_uses: '', used_count: 0, start_date: '2026-01-01', end_date: '2026-01-31', active: true, auto: '', public: false, note: 'Mã thử: đã hết hạn' },
];

// Vùng giao hàng, xét theo thứ tự sort: BUILDING (chung cư) → WARD (phường gần) → PROVINCE → DEFAULT.
// match: WARD = danh sách phường/xã; PROVINCE = tên tỉnh. freeship_min trống = không freeship theo ngưỡng.
const DEMO_ZONES = [
  { id: 'TLV', name: 'Thăng Long Victory', type: 'BUILDING', match: '', province: 'Hà Nội', door_delivery: true, ship_fee: 0, freeship_min: '', sort: 1, active: true, note: 'Giao tận căn hộ' },
  { id: 'GAK', name: 'Golden An Khánh', type: 'BUILDING', match: '', province: 'Hà Nội', door_delivery: true, ship_fee: 0, freeship_min: '', sort: 2, active: true, note: 'Giao tận căn hộ' },
  { id: 'MLA', name: 'MoonLight An Lạc', type: 'BUILDING', match: '', province: 'Hà Nội', door_delivery: true, ship_fee: 0, freeship_min: '', sort: 3, active: true, note: 'Giao tận căn hộ' },
  { id: 'GAN', name: 'Khu vực gần shop (~3km)', type: 'WARD', match: 'Xã An Khánh, Xã Hoài Đức, Xã Sơn Đồng, Phường Tây Mỗ, Phường Đại Mỗ, Phường Dương Nội', province: 'Hà Nội', door_delivery: '', ship_fee: 0, freeship_min: '', sort: 4, active: true, note: 'KIỂM TRA LẠI danh sách phường/xã trong bán kính 3km' },
  { id: 'HN', name: 'Nội thành Hà Nội', type: 'PROVINCE', match: 'Hà Nội', province: '', door_delivery: '', ship_fee: 25000, freeship_min: 500000, sort: 5, active: true, note: 'Freeship đơn từ 500k' },
  { id: 'KHAC', name: 'Tỉnh/thành khác', type: 'DEFAULT', match: '', province: '', door_delivery: '', ship_fee: 35000, freeship_min: '', sort: 6, active: true, note: 'Gửi qua đơn vị vận chuyển' },
];
