/**
 * HAPPINUT — Backend chạy trên Google Apps Script, gắn vào Google Sheet quản lý.
 *
 * Project Apps Script cần 2 file:
 *   - Code.gs   (file này): nhận yêu cầu từ website, đọc/ghi Sheet, gửi email.
 *   - Shared.gs (tự sinh bằng `npm run build:gs`): hàm tính giá + dữ liệu mẫu, dùng chung với website.
 *
 * Lần đầu: chạy hàm setup() để tạo các sheet Products / Vouchers / Orders / Settings kèm dữ liệu mẫu.
 * Xem README.md để biết các bước deploy.
 */

const SHEETS = { products: 'Products', vouchers: 'Vouchers', orders: 'Orders', settings: 'Settings' };
const TZ = 'Asia/Ho_Chi_Minh';
const CACHE_KEY = 'catalog_v1';
const CACHE_SECONDS = 60;
const PRIVATE_SETTINGS = ['notify_email']; // không gửi ra website

const PRODUCT_HEADERS = ['id', 'name', 'category', 'price_250', 'price_500', 'sale_250', 'sale_500', 'image_url', 'short_desc', 'description', 'ingredients', 'nutrition', 'shelf_life', 'stock_250', 'stock_500', 'active', 'sort'];
const VOUCHER_HEADERS = ['code', 'type', 'value', 'min_order', 'max_uses', 'used_count', 'start_date', 'end_date', 'active', 'public', 'note'];
const ORDER_HEADERS = ['order_id', 'created_at', 'name', 'phone', 'address', 'province', 'note', 'items', 'subtotal', 'shipping', 'discount', 'voucher', 'total', 'payment', 'status', 'paid', 'items_json'];
const ORDER_STATUSES = ['Mới', 'Đã xác nhận', 'Đang giao', 'Hoàn tất', 'Huỷ'];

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

// ===================== Đọc dữ liệu Sheet =====================

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('Thiếu sheet "' + name + '". Hãy chạy hàm setup().');
  return sh;
}

/** Đọc một sheet thành danh sách object theo dòng tiêu đề. Mỗi object có _row = số dòng trên Sheet. */
function readTable_(name) {
  const sh = sheet_(name);
  const values = sh.getDataRange().getValues();
  const headers = values.shift().map(function (h) { return String(h).trim(); });
  const rows = [];
  values.forEach(function (r, i) {
    if (r.every(function (c) { return c === '' || c === null; })) return;
    const o = { _row: i + 2 };
    headers.forEach(function (h, j) { if (h) o[h] = r[j]; });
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

function clean_(o) {
  const c = {};
  Object.keys(o).forEach(function (k) {
    if (k.charAt(0) === '_') return;
    c[k] = o[k] instanceof Date ? Utilities.formatDate(o[k], TZ, 'yyyy-MM-dd') : o[k];
  });
  return c;
}

function findVoucher_(rows, code) {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return null;
  for (let i = 0; i < rows.length; i++) if (String(rows[i].code).trim().toUpperCase() === c) return rows[i];
  return null;
}

// ===================== API =====================

function getCatalog_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(CACHE_KEY);
  if (hit) return JSON.parse(hit);

  const settings = readSettings_();
  PRIVATE_SETTINGS.forEach(function (k) { delete settings[k]; });
  const products = readTable_(SHEETS.products).rows
    .filter(function (p) { return String(p.id).trim() && isOn(p.active); })
    .sort(function (a, b) { return (Number(a.sort) || 999) - (Number(b.sort) || 999); })
    .map(clean_);
  const now = new Date();
  const promos = readTable_(SHEETS.vouchers).rows
    .filter(function (v) {
      const probe = Object.assign({}, v, { min_order: 0 });
      return isOn(v.public) && validateVoucher(probe, 0, now).ok;
    })
    .map(function (v) { return { code: v.code, type: v.type, value: v.value, min_order: v.min_order, note: v.note }; });

  const out = { ok: true, settings: settings, products: products, promos: promos };
  try { cache.put(CACHE_KEY, JSON.stringify(out), CACHE_SECONDS); } catch (e) { /* quá 100KB thì bỏ qua cache */ }
  return out;
}

function checkVoucher_(body) {
  const v = findVoucher_(readTable_(SHEETS.vouchers).rows, body.code);
  if (!v) return { ok: false, message: 'Mã giảm giá không tồn tại' };
  const t = computeTotals(body.items || [], readTable_(SHEETS.products).rows, readSettings_(), v, new Date());
  if (!t.voucher) return { ok: false, message: t.voucherMessage };
  return { ok: true, voucher: { code: v.code, type: v.type, value: v.value, min_order: v.min_order }, message: t.voucherMessage };
}

function validateCustomer_(c) {
  if (!c) return 'Thiếu thông tin người nhận';
  if (!String(c.name || '').trim()) return 'Vui lòng nhập họ tên';
  if (!isValidPhone(c.phone)) return 'Số điện thoại không hợp lệ';
  if (!String(c.province || '').trim() || !String(c.ward || '').trim() || !String(c.street || '').trim()) return 'Vui lòng nhập đủ địa chỉ giao hàng';
  return '';
}

/** Chặn công thức (=, +, -, @) bị chèn vào Sheet và giới hạn độ dài. */
function safe_(s, max) {
  s = String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max || 200);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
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

function placeOrder_(body) {
  if (body.website) return { ok: false, message: 'Không gửi được đơn' }; // bẫy bot
  const c = body.customer;
  const err = validateCustomer_(c);
  if (err) return { ok: false, message: err };
  if (!Array.isArray(body.items) || !body.items.length) return { ok: false, message: 'Giỏ hàng đang trống' };
  if (body.items.length > 30) return { ok: false, message: 'Đơn có quá nhiều dòng sản phẩm' };

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, message: 'Hệ thống đang bận, vui lòng bấm Đặt hàng lại.' };
  let order;
  try {
    const products = readTable_(SHEETS.products);
    const vouchers = readTable_(SHEETS.vouchers);
    const orders = readTable_(SHEETS.orders);
    const settings = readSettings_();

    const v = findVoucher_(vouchers.rows, body.voucher);
    if (body.voucher && !v) return { ok: false, code: 'VOUCHER', message: 'Mã giảm giá không tồn tại' };
    const t = computeTotals(body.items, products.rows, settings, v, new Date());
    if (t.errors.length) return { ok: false, message: t.errors.join('. ') };
    if (!t.items.length) return { ok: false, message: 'Giỏ hàng đang trống' };
    if (v && !t.voucher) return { ok: false, code: 'VOUCHER', message: t.voucherMessage };

    const now = new Date();
    const phone = normalizePhone(c.phone);
    order = {
      order_id: nextOrderId_(orders.rows),
      created_at: now.toISOString(),
      name: safe_(c.name, 60),
      phone: phone,
      address: [safe_(c.street, 150), safe_(c.ward, 80), safe_(c.province, 80)].join(', '),
      province: safe_(c.province, 80),
      note: safe_(c.note, 300),
      items: t.items,
      subtotal: t.subtotal,
      shipping: t.shipping,
      discount: t.discount,
      voucher: t.voucher || '',
      total: t.total,
      payment: body.payment === 'BANK' ? 'BANK' : 'COD',
      status: 'Mới',
      paid: false,
    };

    const itemsText = t.items.map(function (i) { return i.name + ' ' + i.size + 'g × ' + i.qty; }).join('\n');
    const row = {
      order_id: order.order_id, created_at: now, name: order.name, phone: "'" + phone, address: order.address,
      province: order.province, note: order.note, items: itemsText, subtotal: t.subtotal, shipping: t.shipping,
      discount: t.discount, voucher: order.voucher, total: t.total, payment: order.payment, status: 'Mới',
      paid: false, items_json: JSON.stringify(t.items),
    };
    orders.sheet.appendRow(orders.headers.map(function (h) { return row[h] !== undefined ? row[h] : ''; }));
    const paidCol = orders.headers.indexOf('paid') + 1;
    if (paidCol > 0) orders.sheet.getRange(orders.sheet.getLastRow(), paidCol).insertCheckboxes();

    // Tăng lượt dùng voucher
    if (t.voucher) {
      const col = vouchers.headers.indexOf('used_count') + 1;
      if (col > 0) vouchers.sheet.getRange(v._row, col).setValue((Number(v.used_count) || 0) + 1);
    }
    // Trừ tồn kho (chỉ khi ô stock có số; ô trống = không giới hạn)
    t.items.forEach(function (i) {
      const p = products.rows.filter(function (x) { return String(x.id) === i.id; })[0];
      const key = 'stock_' + i.size;
      const col = products.headers.indexOf(key) + 1;
      if (p && col > 0 && stockOf(p, i.size) !== null) {
        products.sheet.getRange(p._row, col).setValue(Math.max(0, stockOf(p, i.size) - i.qty));
      }
    });
    SpreadsheetApp.flush();
    CacheService.getScriptCache().remove(CACHE_KEY);
  } finally {
    lock.releaseLock();
  }

  try { notifyNewOrder_(order); } catch (e) { console.error('Gửi email thất bại: ' + e); }
  return { ok: true, order: order };
}

function trackOrder_(id, phone) {
  const notFound = { ok: false, message: 'Không tìm thấy đơn hàng. Kiểm tra lại mã đơn và số điện thoại.' };
  id = String(id || '').trim().toUpperCase();
  if (!id || !phone) return notFound;
  const o = readTable_(SHEETS.orders).rows.filter(function (r) { return String(r.order_id).trim().toUpperCase() === id; })[0];
  if (!o || normalizePhone(String(o.phone).replace(/^'/, '')) !== normalizePhone(phone)) return notFound;
  let items = [];
  try { items = JSON.parse(o.items_json || '[]'); } catch (e) { /* giữ rỗng */ }
  return {
    ok: true,
    order: {
      order_id: o.order_id,
      created_at: o.created_at instanceof Date ? o.created_at.toISOString() : String(o.created_at),
      address: o.address,
      items: items,
      subtotal: o.subtotal, shipping: o.shipping, discount: o.discount, voucher: o.voucher, total: o.total,
      payment: o.payment, status: String(o.status || 'Mới'), paid: o.paid === true || String(o.paid).toUpperCase() === 'TRUE',
    },
  };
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
    '<p><b>' + escHtml_(o.name) + '</b> · ' + o.phone + '<br>' + escHtml_(o.address) + (o.note ? '<br><i>Ghi chú: ' + escHtml_(o.note) + '</i>' : '') + '</p>' +
    '<table cellpadding="4">' + rows + '</table>' +
    '<p>Tạm tính: ' + formatMoney(o.subtotal) + '<br>Ship: ' + formatMoney(o.shipping) +
    (o.discount ? '<br>Giảm (' + o.voucher + '): −' + formatMoney(o.discount) : '') +
    '<br><b>Tổng: ' + formatMoney(o.total) + '</b> · ' + (o.payment === 'BANK' ? 'Chuyển khoản' : 'COD') + '</p>' +
    '<p><a href="' + SpreadsheetApp.getActive().getUrl() + '">Mở Sheet quản lý</a></p>';
  MailApp.sendEmail({ to: to, subject: '[Happinut] Đơn mới ' + o.order_id + ' – ' + formatMoney(o.total), htmlBody: html });
}

// ===================== Cài đặt lần đầu =====================

/** Chạy 1 lần: tạo 4 sheet, tiêu đề, dữ liệu mẫu và định dạng. Không ghi đè sheet đã có dữ liệu. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(TZ);

  makeSheet_(ss, SHEETS.products, PRODUCT_HEADERS, DEMO_PRODUCTS.map(function (p) {
    return PRODUCT_HEADERS.map(function (h) { return p[h] === undefined ? '' : p[h]; });
  }));
  makeSheet_(ss, SHEETS.vouchers, VOUCHER_HEADERS, DEMO_VOUCHERS.map(function (v) {
    return VOUCHER_HEADERS.map(function (h) { return v[h] === undefined ? '' : v[h]; });
  }));
  const settingsRows = Object.keys(DEMO_SETTINGS).map(function (k) { return [k, DEMO_SETTINGS[k]]; });
  settingsRows.push(['notify_email', Session.getActiveUser().getEmail() || '']);
  makeSheet_(ss, SHEETS.settings, ['key', 'value'], settingsRows);
  const orders = makeSheet_(ss, SHEETS.orders, ORDER_HEADERS, []);

  // Cột trạng thái dạng dropdown, cột "paid" dạng ô tick, ẩn cột items_json
  const statusCol = ORDER_HEADERS.indexOf('status') + 1;
  const paidCol = ORDER_HEADERS.indexOf('paid') + 1;
  orders.getRange(2, statusCol, 1000, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(ORDER_STATUSES, true).build());
  // (Không chèn ô tick sẵn cho 1000 dòng: ô tick chứa FALSE khiến appendRow ghi xuống dòng 1002.
  //  Mỗi đơn mới được chèn ô tick riêng trong placeOrder_.)
  orders.getRange(2, ORDER_HEADERS.indexOf('created_at') + 1, 1000, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  ['subtotal', 'shipping', 'discount', 'total'].forEach(function (h) {
    orders.getRange(2, ORDER_HEADERS.indexOf(h) + 1, 1000, 1).setNumberFormat('#,##0');
  });
  orders.hideColumns(ORDER_HEADERS.indexOf('items_json') + 1);
  orders.getRange(2, ORDER_HEADERS.indexOf('items') + 1, 1000, 1).setWrap(true);

  // Tô màu theo trạng thái đơn
  const range = orders.getRange(2, 1, 1000, ORDER_HEADERS.length);
  const colLetter = String.fromCharCode(64 + statusCol);
  const colors = { 'Mới': '#fff3cd', 'Đã xác nhận': '#dbeafe', 'Đang giao': '#e0e7ff', 'Hoàn tất': '#dcfce7', 'Huỷ': '#f3f4f6' };
  orders.setConditionalFormatRules(Object.keys(colors).map(function (s) {
    return SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=$' + colLetter + '2="' + s + '"').setBackground(colors[s]).setRanges([range]).build();
  }));

  const vSheet = ss.getSheetByName(SHEETS.vouchers);
  vSheet.getRange(2, VOUCHER_HEADERS.indexOf('type') + 1, 500, 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(['FIXED', 'FREESHIP'], true).build());
  ['start_date', 'end_date'].forEach(function (h) {
    vSheet.getRange(2, VOUCHER_HEADERS.indexOf(h) + 1, 500, 1).setNumberFormat('yyyy-mm-dd');
  });

  // Xoá "Sheet1" mặc định nếu còn trống
  const def = ss.getSheetByName('Sheet1') || ss.getSheetByName('Trang tính1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  onEdit();
  console.log('Đã tạo xong các sheet cho Happinut.');
}

function makeSheet_(ss, name, headers, rows) {
  let sh = ss.getSheetByName(name);
  if (sh && sh.getLastRow() > 0) return sh; // đã có dữ liệu → giữ nguyên
  if (!sh) sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#5a3a22').setFontColor('#fff8ee');
  sh.setFrozenRows(1);
  if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
  sh.autoResizeColumns(1, headers.length);
  return sh;
}


// =====================================================================
// FILE TỰ SINH bằng `npm run build:gs` — ĐỪNG SỬA TRỰC TIẾP.
// Nguồn: src/pricing.js và src/demo-data.js
// =====================================================================

// Logic tính giá dùng chung cho website VÀ server.
// `npm run build:gs` chép file này sang apps-script/Shared.gs, nên web và Apps Script
// luôn tính giá giống nhau. Sửa ở đây rồi chạy lại lệnh đó, dán Shared.gs mới lên Apps Script.

const SIZES = ['250', '500'];
const MAX_QTY = 50;

function formatMoney(n) {
  // Không dùng Intl để chạy giống hệt trên Apps Script
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '₫';
}

/** Ô trống = bật. Chỉ FALSE / 0 / no / không mới là tắt. */
function isOn(x) {
  if (x === false || x === 0) return false;
  return !/^(false|0|no|không|khong)$/i.test(String(x ?? '').trim());
}

function num(x) {
  const n = Number(String(x ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function hasValue(x) {
  return x !== undefined && x !== null && String(x).trim() !== '';
}

/** Giá 1 gói theo size: dùng giá sale nếu có và nhỏ hơn giá gốc. */
function unitPrice(p, size) {
  const base = num(p['price_' + size]);
  const sale = num(p['sale_' + size]);
  return sale > 0 && sale < base ? sale : base;
}

/** Số gói còn trong kho; null = không giới hạn (ô trống). */
function stockOf(p, size) {
  const s = p['stock_' + size];
  return hasValue(s) ? num(s) : null;
}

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
  const minOrder = num(v.min_order);
  if (subtotal < minOrder) {
    return { ok: false, message: `Đơn từ ${formatMoney(minOrder)} mới dùng được mã này (còn thiếu ${formatMoney(minOrder - subtotal)})` };
  }
  const type = String(v.type || '').trim().toUpperCase();
  if (type !== 'FIXED' && type !== 'FREESHIP') return { ok: false, message: 'Mã giảm giá không hợp lệ' };
  return { ok: true, message: '' };
}

/**
 * Tính tiền một đơn.
 * lines: [{ id, size, qty }]
 * products: danh sách sản phẩm (dạng dòng của sheet Products)
 * settings: { ship_fee, freeship_threshold }
 * voucher: dòng voucher (hoặc null)
 */
function computeTotals(lines, products, settings, voucher, now = new Date()) {
  const byId = {};
  for (const p of products) byId[String(p.id)] = p;

  const items = [];
  const errors = [];
  for (const line of lines || []) {
    const p = byId[String(line.id)];
    const size = String(line.size);
    const qty = Math.floor(num(line.qty));
    if (!p || !isOn(p.active)) { errors.push('Có sản phẩm trong giỏ không còn bán'); continue; }
    if (!SIZES.includes(size)) { errors.push(`${p.name}: size không hợp lệ`); continue; }
    if (qty < 1 || qty > MAX_QTY) { errors.push(`${p.name} ${size}g: số lượng phải từ 1 đến ${MAX_QTY}`); continue; }
    const unit = unitPrice(p, size);
    if (unit <= 0) { errors.push(`${p.name} ${size}g hiện không bán`); continue; }
    const stock = stockOf(p, size);
    if (stock !== null && stock < qty) {
      errors.push(stock <= 0 ? `${p.name} ${size}g đã hết hàng` : `${p.name} ${size}g chỉ còn ${stock} gói`);
      continue;
    }
    items.push({ id: String(p.id), name: p.name, size, qty, unit, line: unit * qty });
  }

  const subtotal = items.reduce((s, i) => s + i.line, 0);
  const shipFee = num(settings?.ship_fee);
  const threshold = num(settings?.freeship_threshold);
  const shipping = subtotal === 0 ? 0 : threshold > 0 && subtotal >= threshold ? 0 : shipFee;

  let discount = 0;
  let voucherCode = null;
  let voucherType = null;
  let voucherMessage = '';
  if (voucher) {
    const check = validateVoucher(voucher, subtotal, now);
    if (check.ok) {
      voucherCode = String(voucher.code).trim().toUpperCase();
      voucherType = String(voucher.type).trim().toUpperCase();
      discount = voucherType === 'FIXED' ? Math.min(num(voucher.value), subtotal) : shipping;
      if (voucherType === 'FREESHIP' && shipping === 0) voucherMessage = 'Đơn đã được miễn phí ship sẵn';
    } else {
      voucherMessage = check.message;
    }
  }

  return {
    items,
    errors,
    subtotal,
    shipping,
    discount,
    total: subtotal + shipping - discount,
    voucher: voucherCode,
    voucherType,
    voucherMessage,
    freeshipRemaining: threshold > 0 ? Math.max(0, threshold - subtotal) : null,
    freeshipThreshold: threshold,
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
  ship_fee: 30000,
  freeship_threshold: 500000,
  bank_id: 'VCB',
  account_no: '0000000000',
  account_name: 'HAPPINUT',
};

const DEMO_PRODUCTS = [
  { id: 'dieu-rang-muoi', name: 'Hạt điều rang muối', category: 'Hạt điều', price_250: 115000, price_500: 220000, sale_250: '', sale_500: 199000, image_url: '', short_desc: 'Điều Bình Phước loại A, rang củi giòn thơm', description: 'Hạt điều Bình Phước tuyển chọn loại A (W320), rang củi theo cách truyền thống với chút muối biển, giữ nguyên lớp vỏ lụa mỏng. Giòn, béo, mặn nhẹ — ăn vặt hay đãi khách đều hợp.', ingredients: 'Hạt điều, muối biển', nutrition: '~ 580 kcal / 100g · Đạm 18g · Chất béo tốt 46g', shelf_life: '6 tháng kể từ ngày sản xuất', stock_250: '', stock_500: '', active: true, sort: 1 },
  { id: 'dieu-toi-ot', name: 'Hạt điều tỏi ớt', category: 'Hạt điều', price_250: 125000, price_500: 240000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Cay nhẹ, thơm tỏi phi — vị "gây nghiện"', description: 'Hạt điều rang tỏi phi và ớt sấy, cay vừa phải, thơm lừng. Món nhâm nhi được yêu thích nhất ở Happinut.', ingredients: 'Hạt điều, tỏi, ớt, muối, dầu thực vật', nutrition: '~ 585 kcal / 100g', shelf_life: '4 tháng kể từ ngày sản xuất', stock_250: '', stock_500: '', active: true, sort: 2 },
  { id: 'mac-ca', name: 'Hạt mắc ca nứt vỏ', category: 'Mắc ca', price_250: 95000, price_500: 180000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Mắc ca Đắk Lắk, sấy nứt sẵn, kèm dụng cụ tách', description: 'Mắc ca Tây Nguyên sấy chín, vỏ nứt sẵn, chỉ cần một xoay là tách. Nhân béo ngậy, thơm sữa.', ingredients: 'Hạt mắc ca', nutrition: '~ 718 kcal / 100g · Omega-7, chất xơ', shelf_life: '6 tháng', stock_250: '', stock_500: '', active: true, sort: 3 },
  { id: 'oc-cho-my', name: 'Hạt óc chó Mỹ', category: 'Óc chó', price_250: 105000, price_500: 200000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Óc chó vàng nhập khẩu, giàu Omega-3', description: 'Óc chó vàng nhập khẩu từ California, sấy nguyên vỏ, nhân sáng màu, không đắng.', ingredients: 'Hạt óc chó', nutrition: '~ 654 kcal / 100g · Omega-3 (ALA)', shelf_life: '6 tháng', stock_250: '', stock_500: '', active: true, sort: 4 },
  { id: 'hanh-nhan-bo', name: 'Hạnh nhân rang bơ', category: 'Hạnh nhân', price_250: 99000, price_500: 189000, sale_250: 89000, sale_500: '', image_url: '', short_desc: 'Hạnh nhân Úc rang bơ, giòn ngọt nhẹ', description: 'Hạnh nhân Úc rang bơ lạt, thơm béo, giòn tan, hợp cho trẻ nhỏ và người lớn tuổi.', ingredients: 'Hạnh nhân, bơ lạt', nutrition: '~ 600 kcal / 100g · Vitamin E', shelf_life: '5 tháng', stock_250: '', stock_500: '', active: true, sort: 5 },
  { id: 'de-cuoi', name: 'Hạt dẻ cười', category: 'Hạt dẻ cười', price_250: 135000, price_500: 260000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Dẻ cười Mỹ, hạt to, nứt miệng tự nhiên', description: 'Dẻ cười nhập khẩu Mỹ, rang muối nhẹ, hạt to và nứt miệng tự nhiên, nhân xanh đẹp.', ingredients: 'Hạt dẻ cười, muối', nutrition: '~ 560 kcal / 100g', shelf_life: '6 tháng', stock_250: '', stock_500: 0, active: true, sort: 6 },
  { id: 'bi-xanh', name: 'Hạt bí xanh tách vỏ', category: 'Hạt nhỏ', price_250: 65000, price_500: 120000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Bí xanh Ấn Độ, giàu kẽm & magie', description: 'Nhân hạt bí xanh sấy giòn, rắc lên salad, sữa chua hoặc ăn trực tiếp.', ingredients: 'Hạt bí xanh', nutrition: '~ 560 kcal / 100g · Kẽm, Magie', shelf_life: '6 tháng', stock_250: '', stock_500: '', active: true, sort: 7 },
  { id: 'huong-duong-dua', name: 'Hạt hướng dương vị dừa', category: 'Hạt nhỏ', price_250: 35000, price_500: 65000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Món cắn hạt ngày Tết, thơm vị dừa', description: 'Hướng dương hạt to, tẩm vị dừa thơm, cắn giòn — món không thể thiếu khi quây quần.', ingredients: 'Hạt hướng dương, hương dừa, muối', nutrition: '~ 580 kcal / 100g', shelf_life: '6 tháng', stock_250: '', stock_500: '', active: true, sort: 8 },
  { id: 'granola', name: 'Granola siêu hạt', category: 'Granola', price_250: 89000, price_500: 165000, sale_250: '', sale_500: 149000, image_url: '', short_desc: '70% hạt & quả sấy, ít ngọt, mật ong', description: 'Yến mạch nướng cùng điều, hạnh nhân, óc chó, bí xanh, nho khô và mật ong. Ăn sáng với sữa chua hoặc sữa hạt.', ingredients: 'Yến mạch, hạt điều, hạnh nhân, óc chó, hạt bí, nho khô, mật ong', nutrition: '~ 470 kcal / 100g', shelf_life: '3 tháng', stock_250: '', stock_500: '', active: true, sort: 9 },
  { id: 'mix-5-hat', name: 'Mix 5 loại hạt dinh dưỡng', category: 'Hạt mix', price_250: 110000, price_500: 210000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Điều, mắc ca, óc chó, hạnh nhân, nho khô', description: 'Hỗn hợp 5 loại hạt và quả sấy đã cân đối, tiện mang đi làm, ăn giữa giờ.', ingredients: 'Hạt điều, mắc ca, óc chó, hạnh nhân, nho khô', nutrition: '~ 560 kcal / 100g', shelf_life: '4 tháng', stock_250: '', stock_500: '', active: true, sort: 10 },
  { id: 'mix-ba-bau', name: 'Mix hạt cho mẹ bầu', category: 'Hạt mix', price_250: 129000, price_500: 245000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Óc chó, hạnh nhân, mắc ca — không muối, không đường', description: 'Hạt sấy mộc, không tẩm ướp, tỉ lệ óc chó cao giàu DHA thực vật — gợi ý cho mẹ bầu và mẹ sau sinh.', ingredients: 'Óc chó, hạnh nhân, mắc ca, hạt bí', nutrition: '~ 640 kcal / 100g', shelf_life: '4 tháng', stock_250: '', stock_500: '', active: true, sort: 11 },
  { id: 'chia-uc', name: 'Hạt chia Úc', category: 'Hạt nhỏ', price_250: 55000, price_500: 100000, sale_250: '', sale_500: '', image_url: '', short_desc: 'Chia đen Úc, ngâm nở nhanh, giàu chất xơ', description: 'Hạt chia đen nhập khẩu Úc, sạch, nở đều. Pha nước, làm pudding hoặc rắc lên sinh tố.', ingredients: 'Hạt chia', nutrition: '~ 486 kcal / 100g · Chất xơ 34g', shelf_life: '12 tháng', stock_250: '', stock_500: '', active: true, sort: 12 },
];

const DEMO_VOUCHERS = [
  { code: 'GIAM30K', type: 'FIXED', value: 30000, min_order: 300000, max_uses: 100, used_count: 0, start_date: '', end_date: '', active: true, public: true, note: 'Giảm 30k cho đơn từ 300k' },
  { code: 'FREESHIP', type: 'FREESHIP', value: '', min_order: 200000, max_uses: '', used_count: 0, start_date: '', end_date: '', active: true, public: true, note: 'Miễn phí ship cho đơn từ 200k' },
  { code: 'TET2027', type: 'FIXED', value: 50000, min_order: 500000, max_uses: 200, used_count: 0, start_date: '2027-01-15', end_date: '2027-02-15', active: true, public: false, note: 'Giảm 50k mùa Tết' },
  { code: 'HETHAN', type: 'FIXED', value: 20000, min_order: 0, max_uses: '', used_count: 0, start_date: '2026-01-01', end_date: '2026-01-31', active: true, public: false, note: 'Mã thử: đã hết hạn' },
];
