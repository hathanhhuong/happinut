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
  hotline: '0971 359 196',
  zalo: '0971359196',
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
