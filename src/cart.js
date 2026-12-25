// Giỏ hàng lưu trong localStorage của trình duyệt.
import { MAX_QTY } from './pricing.js';

const KEY = 'hn_cart_v1';
const VKEY = 'hn_voucher_v1';

function read() {
  try {
    const items = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function write(items) {
  localStorage.setItem(KEY, JSON.stringify(items));
  window.dispatchEvent(new CustomEvent('cart:change'));
}

export const cart = {
  items: read,
  count() {
    return read().reduce((s, i) => s + i.qty, 0);
  },
  add(id, size, qty = 1) {
    const items = read();
    const found = items.find((i) => i.id === id && i.size === size);
    if (found) found.qty = Math.min(MAX_QTY, found.qty + qty);
    else items.push({ id, size, qty: Math.min(MAX_QTY, qty) });
    write(items);
  },
  setQty(id, size, qty) {
    let items = read();
    if (qty <= 0) items = items.filter((i) => !(i.id === id && i.size === size));
    else {
      const found = items.find((i) => i.id === id && i.size === size);
      if (found) found.qty = Math.min(MAX_QTY, qty);
    }
    write(items);
  },
  remove(id, size) {
    write(read().filter((i) => !(i.id === id && i.size === size)));
  },
  clear() {
    localStorage.removeItem(VKEY);
    write([]);
  },
  // Voucher đã áp (đã được server xác nhận): { code, type, value, min_order }
  voucher() {
    try {
      return JSON.parse(localStorage.getItem(VKEY) || 'null');
    } catch {
      return null;
    }
  },
  setVoucher(v) {
    if (v) localStorage.setItem(VKEY, JSON.stringify(v));
    else localStorage.removeItem(VKEY);
    window.dispatchEvent(new CustomEvent('cart:change'));
  },
};

// Đồng bộ khi mở nhiều tab
window.addEventListener('storage', (e) => {
  if (e.key === KEY || e.key === VKEY) window.dispatchEvent(new CustomEvent('cart:change'));
});
