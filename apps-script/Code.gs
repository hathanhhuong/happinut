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
