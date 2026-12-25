import { API_URL, DEMO_MODE } from './config.js';
import { computeTotals, isOn, normalizePhone, isValidPhone, validateVoucher } from './pricing.js';
import { DEMO_PRODUCTS, DEMO_SETTINGS, DEMO_VOUCHERS } from './demo-data.js';

const CATALOG_KEY = 'hn_catalog_v1';
const CATALOG_TTL = 5 * 60 * 1000;

// ---------- Gọi Google Apps Script ----------
async function getRemote(params) {
  const url = API_URL + '?' + new URLSearchParams(params).toString();
  const res = await fetch(url);
  if (!res.ok) throw new Error('Không kết nối được máy chủ (' + res.status + ')');
  return res.json();
}

async function postRemote(body) {
  // Gửi dạng text/plain để trình duyệt không gửi preflight CORS (Apps Script không hỗ trợ).
  const res = await fetch(API_URL, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error('Không kết nối được máy chủ (' + res.status + ')');
  return res.json();
}

// ---------- Chế độ DEMO (mô phỏng đúng logic của Code.gs) ----------
const demoDb = {
  vouchers() {
    const used = JSON.parse(localStorage.getItem('hn_demo_voucher_used') || '{}');
    return DEMO_VOUCHERS.map((v) => ({ ...v, used_count: (Number(v.used_count) || 0) + (used[v.code] || 0) }));
  },
  useVoucher(code) {
    const used = JSON.parse(localStorage.getItem('hn_demo_voucher_used') || '{}');
    used[code] = (used[code] || 0) + 1;
    localStorage.setItem('hn_demo_voucher_used', JSON.stringify(used));
  },
  orders() {
    return JSON.parse(localStorage.getItem('hn_demo_orders') || '[]');
  },
  saveOrders(list) {
    localStorage.setItem('hn_demo_orders', JSON.stringify(list));
  },
};

function findVoucher(list, code) {
  const c = String(code || '').trim().toUpperCase();
  return c ? list.find((v) => String(v.code).trim().toUpperCase() === c) || null : null;
}

function publicPromos(vouchers) {
  const now = new Date();
  return vouchers
    .filter((v) => isOn(v.public) && validateVoucher({ ...v, min_order: 0 }, 0, now).ok)
    .map((v) => ({ code: v.code, type: v.type, value: v.value, min_order: v.min_order, note: v.note }));
}

function makeOrderId(existing) {
  const d = new Date();
  const ymd = String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  const prefix = `HN-${ymd}-`;
  const n = existing.filter((o) => o.order_id.startsWith(prefix)).length + 1;
  return prefix + String(n).padStart(3, '0');
}

const demo = {
  async catalog() {
    return {
      ok: true,
      settings: DEMO_SETTINGS,
      products: DEMO_PRODUCTS.filter((p) => isOn(p.active)),
      promos: publicPromos(demoDb.vouchers()),
    };
  },
  async checkVoucher({ code, items }) {
    const v = findVoucher(demoDb.vouchers(), code);
    if (!v) return { ok: false, message: 'Mã giảm giá không tồn tại' };
    const t = computeTotals(items, DEMO_PRODUCTS, DEMO_SETTINGS, v);
    if (!t.voucher) return { ok: false, message: t.voucherMessage };
    return { ok: true, voucher: { code: v.code, type: v.type, value: v.value, min_order: v.min_order }, message: t.voucherMessage };
  },
  async placeOrder(payload) {
    const err = validateCustomer(payload.customer);
    if (err) return { ok: false, message: err };
    const vouchers = demoDb.vouchers();
    const v = findVoucher(vouchers, payload.voucher);
    if (payload.voucher && !v) return { ok: false, code: 'VOUCHER', message: 'Mã giảm giá không tồn tại' };
    const t = computeTotals(payload.items, DEMO_PRODUCTS, DEMO_SETTINGS, v);
    if (t.errors.length) return { ok: false, message: t.errors.join('. ') };
    if (!t.items.length) return { ok: false, message: 'Giỏ hàng đang trống' };
    if (v && !t.voucher) return { ok: false, code: 'VOUCHER', message: t.voucherMessage };
    const orders = demoDb.orders();
    const c = payload.customer;
    const order = {
      order_id: makeOrderId(orders),
      created_at: new Date().toISOString(),
      name: c.name.trim(),
      phone: normalizePhone(c.phone),
      address: [c.street, c.ward, c.province].map((s) => String(s).trim()).join(', '),
      province: c.province,
      note: c.note || '',
      items: t.items,
      subtotal: t.subtotal,
      shipping: t.shipping,
      discount: t.discount,
      voucher: t.voucher || '',
      total: t.total,
      payment: payload.payment === 'BANK' ? 'BANK' : 'COD',
      status: 'Mới',
      paid: false,
    };
    orders.push(order);
    demoDb.saveOrders(orders);
    if (t.voucher) demoDb.useVoucher(t.voucher);
    return { ok: true, order };
  },
  async trackOrder({ id, phone }) {
    const o = demoDb.orders().find((x) => x.order_id === String(id).trim().toUpperCase());
    if (!o || o.phone !== normalizePhone(phone)) return { ok: false, message: 'Không tìm thấy đơn hàng. Kiểm tra lại mã đơn và số điện thoại.' };
    return { ok: true, order: o };
  },
};

export function validateCustomer(c) {
  if (!c) return 'Thiếu thông tin người nhận';
  if (!String(c.name || '').trim()) return 'Vui lòng nhập họ tên';
  if (!isValidPhone(c.phone)) return 'Số điện thoại không hợp lệ';
  if (!String(c.province || '').trim() || !String(c.ward || '').trim() || !String(c.street || '').trim()) return 'Vui lòng nhập đủ địa chỉ giao hàng';
  return '';
}

// ---------- API dùng trong các trang ----------
export async function getCatalog({ fresh = false } = {}) {
  if (!fresh) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(CATALOG_KEY) || 'null');
      if (cached && Date.now() - cached.at < CATALOG_TTL) return cached.data;
    } catch { /* bỏ qua cache hỏng */ }
  }
  const data = DEMO_MODE ? await demo.catalog() : await getRemote({ action: 'catalog' });
  if (!data.ok) throw new Error(data.message || 'Không tải được danh sách sản phẩm');
  sessionStorage.setItem(CATALOG_KEY, JSON.stringify({ at: Date.now(), data }));
  return data;
}

export function clearCatalogCache() {
  sessionStorage.removeItem(CATALOG_KEY);
}

export function checkVoucher(code, items) {
  return DEMO_MODE ? demo.checkVoucher({ code, items }) : postRemote({ action: 'checkVoucher', code, items });
}

export function placeOrder(payload) {
  return DEMO_MODE ? demo.placeOrder(payload) : postRemote({ action: 'placeOrder', ...payload });
}

export function trackOrder(id, phone) {
  return DEMO_MODE ? demo.trackOrder({ id, phone }) : getRemote({ action: 'track', id, phone });
}
