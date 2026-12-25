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
