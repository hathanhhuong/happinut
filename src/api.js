import { API_URL, DEMO_MODE } from './config.js';

const CATALOG_KEY = 'hn_catalog_v2';
const CATALOG_TTL = 60 * 1000; // 1 phút: sửa Sheet xong web cập nhật nhanh

// ---------- Kết nối: Google Apps Script thật, hoặc bản demo chạy trong trình duyệt ----------
let demoPromise = null;
function demo() {
  if (!demoPromise) demoPromise = import('./demo-backend.js').then((m) => m.createDemoBackend());
  return demoPromise;
}

export async function apiGet(params) {
  if (DEMO_MODE) return (await demo()).get(params);
  const res = await fetch(API_URL + '?' + new URLSearchParams(params).toString());
  if (!res.ok) throw new Error('Không kết nối được máy chủ (' + res.status + ')');
  return res.json();
}

export async function apiPost(body) {
  if (DEMO_MODE) return (await demo()).post(body);
  // Gửi dạng text/plain để trình duyệt không gửi preflight CORS (Apps Script không hỗ trợ).
  const res = await fetch(API_URL, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error('Không kết nối được máy chủ (' + res.status + ')');
  return res.json();
}

// ---------- API dùng trong các trang khách ----------
export async function getCatalog({ fresh = false } = {}) {
  if (!fresh) {
    try {
      const cached = JSON.parse(sessionStorage.getItem(CATALOG_KEY) || 'null');
      if (cached && Date.now() - cached.at < CATALOG_TTL) return cached.data;
    } catch { /* bỏ qua cache hỏng */ }
  }
  const data = await apiGet({ action: 'catalog' });
  if (!data.ok) throw new Error(data.message || 'Không tải được danh sách sản phẩm');
  sessionStorage.setItem(CATALOG_KEY, JSON.stringify({ at: Date.now(), data }));
  return data;
}

export function clearCatalogCache() {
  sessionStorage.removeItem(CATALOG_KEY);
}

export function checkVoucher(code, items, address) {
  return apiPost({ action: 'checkVoucher', code, items, address });
}

export function placeOrder(payload) {
  return apiPost({ action: 'placeOrder', ...payload });
}

export function trackOrder(id, phone) {
  return apiGet({ action: 'track', id, phone });
}
