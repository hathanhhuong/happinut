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
