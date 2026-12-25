// Logic tính giá dùng chung cho website VÀ server.
// `npm run build:gs` chép file này sang apps-script/Shared.gs, nên web và Apps Script
// luôn tính giá giống nhau. Sửa ở đây rồi chạy lại lệnh đó, dán Shared.gs mới lên Apps Script.

export const SIZES = ['250', '500'];
export const MAX_QTY = 50;

export function formatMoney(n) {
  // Không dùng Intl để chạy giống hệt trên Apps Script
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '₫';
}

/** Ô trống = bật. Chỉ FALSE / 0 / no / không mới là tắt. */
export function isOn(x) {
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
export function unitPrice(p, size) {
  const base = num(p['price_' + size]);
  const sale = num(p['sale_' + size]);
  return sale > 0 && sale < base ? sale : base;
}

/** Số gói còn trong kho; null = không giới hạn (ô trống). */
export function stockOf(p, size) {
  const s = p['stock_' + size];
  return hasValue(s) ? num(s) : null;
}

export function normalizePhone(raw) {
  let s = String(raw ?? '').replace(/[^\d+]/g, '');
  if (s.startsWith('+84')) s = '0' + s.slice(3);
  else if (s.startsWith('84') && s.length === 11) s = '0' + s.slice(2);
  else if (s.length === 9 && !s.startsWith('0')) s = '0' + s; // Sheet hay làm mất số 0 đầu
  return s;
}

export function isValidPhone(raw) {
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
export function validateVoucher(v, subtotal, now = new Date()) {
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
export function computeTotals(lines, products, settings, voucher, now = new Date()) {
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
