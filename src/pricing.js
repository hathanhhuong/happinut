// Logic nghiệp vụ dùng chung cho website VÀ server (Apps Script).
// `npm run build:gs` chép file này sang apps-script/Shared.gs, nên web và server luôn tính giống nhau.
// Sửa ở đây rồi chạy lại lệnh đó, dán AllInOne.gs mới lên Apps Script.

export const SIZES = ['250', '500'];
export const MAX_QTY = 50;
export const ORDER_STATUSES = ['Chờ xác nhận', 'Đã xác nhận', 'Đã chuẩn bị', 'Đang giao', 'Hoàn tất', 'Huỷ'];
/** Trạng thái được phép chuyển tới (admin). Huỷ và Hoàn tất là trạng thái cuối. */
export const NEXT_STATUSES = {
  'Chờ xác nhận': ['Đã xác nhận', 'Huỷ'],
  'Đã xác nhận': ['Đã chuẩn bị', 'Đang giao', 'Huỷ'],
  'Đã chuẩn bị': ['Đang giao', 'Huỷ'],
  'Đang giao': ['Hoàn tất', 'Huỷ'],
  'Hoàn tất': [],
  'Huỷ': [],
};

export function normalizeStatus(s) {
  const t = String(s ?? '').trim();
  if (!t || t === 'Mới') return 'Chờ xác nhận';
  if (t === 'Hủy') return 'Huỷ';
  return t;
}

export function formatMoney(n) {
  // Không dùng Intl để chạy giống hệt trên Apps Script
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? '-' : '') + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '₫';
}

export function formatGrams(g) {
  const v = Number(g) || 0;
  if (Math.abs(v) >= 1000) return (Math.round(v / 100) / 10).toString().replace('.', ',') + 'kg';
  return Math.round(v) + 'g';
}

/** Ô trống = bật. Chỉ FALSE / 0 / no / không mới là tắt. (Dùng cho active, public.) */
export function isOn(x) {
  if (x === false || x === 0) return false;
  return !/^(false|0|no|không|khong)$/i.test(String(x ?? '').trim());
}

/** Phải ghi rõ TRUE / có / x mới là bật; ô trống = tắt. (Dùng cho auto, featured, door_delivery.) */
export function isTrue(x) {
  if (x === true) return true;
  return /^(true|1|yes|có|co|x)$/i.test(String(x ?? '').trim());
}

export function num(x) {
  if (typeof x === 'number') return Number.isFinite(x) ? x : 0;
  const n = Number(String(x ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function hasValue(x) {
  return x !== undefined && x !== null && String(x).trim() !== '';
}

/** Bỏ dấu, chữ thường, gộp khoảng trắng: "Hà  Nội" → "ha noi". */
export function foldText(s) {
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
export function unitPrice(p, size) {
  const base = num(p['price_' + size]);
  const sale = num(p['sale_' + size]);
  return sale > 0 && sale < base ? sale : base;
}

/** Tồn kho (gram); null = không giới hạn (ô trống). */
export function stockGrams(p) {
  return hasValue(p?.stock_g) ? num(p.stock_g) : null;
}

/** Thành phần combo: "dieu:200, macca:150" → [{id:'dieu', grams:200}, …]. Sản phẩm thường → []. */
export function parseCombo(p) {
  return splitList(p?.combo_items).map((part) => {
    const [id, g] = part.split(':').map((x) => x.trim());
    return { id, grams: num(g) };
  }).filter((x) => x.id && x.grams > 0);
}

/** Số gram cần trừ kho cho 1 gói, theo từng sản phẩm gốc. */
export function packParts(p, size) {
  const combo = parseCombo(p);
  return combo.length ? combo : [{ id: String(p.id), grams: Number(size) }];
}

/**
 * Còn bán được tối đa bao nhiêu gói (null = không giới hạn).
 * used: số gram đã dùng cho các dòng khác trong giỏ { productId: grams }.
 */
export function availablePacks(p, size, byId, used) {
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

export function indexProducts(products) {
  const byId = {};
  for (const p of products || []) byId[String(p.id)] = p;
  return byId;
}

// ===================== Khách hàng & địa chỉ =====================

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

export function isBuilding(c) {
  return String(c?.type || '').toUpperCase() === 'BUILDING';
}

/** Trả về '' nếu hợp lệ, hoặc câu báo lỗi. */
export function validateCustomer(c) {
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

export function addressText(c) {
  const t = (k) => String(c?.[k] || '').trim();
  if (isBuilding(c)) return `Căn ${t('apartment')}, Tòa ${t('tower')}, ${t('building')}`;
  return [t('street'), t('ward'), t('province')].filter(Boolean).join(', ');
}

// ===================== Vùng giao hàng =====================

function zoneType(z) {
  return String(z?.type || '').trim().toUpperCase();
}

export function activeZones(zones) {
  return (zones || []).filter((z) => hasValue(z.id) && isOn(z.active))
    .slice().sort((a, b) => (num(a.sort) || 999) - (num(b.sort) || 999));
}

export function buildingZones(zones) {
  return activeZones(zones).filter((z) => zoneType(z) === 'BUILDING');
}

/**
 * Xác định vùng giao cho địa chỉ khách. Thứ tự: chung cư → phường gần → tỉnh → mặc định.
 * Trả về null nếu chưa có địa chỉ hoặc chung cư không có trong danh sách.
 */
export function resolveZone(address, zones, settings) {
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

export function voucherType(v) {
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
export function validateVoucher(v, subtotal, now = new Date()) {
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
export function voucherDiscount(v, subtotal) {
  const type = voucherType(v);
  let d = 0;
  if (type === 'FIXED') d = num(v.value);
  if (type === 'PERCENT') {
    d = Math.floor((subtotal * num(v.value)) / 100 / 1000) * 1000;
    if (num(v.max_discount) > 0) d = Math.min(d, num(v.max_discount));
  }
  return Math.max(0, Math.min(d, subtotal));
}

export function voucherLabel(v) {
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
export function computeTotals(lines, products, opts = {}) {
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
