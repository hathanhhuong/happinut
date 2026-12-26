// Ghi nhớ thông tin khách NGAY TRÊN TRÌNH DUYỆT của khách (không gửi đi đâu cả),
// để lần sau đặt hàng không phải nhập lại. Khách có thể xoá bất cứ lúc nào.

const KEY = 'hn_customer_v1';

function read() {
  try {
    return { name: '', phone: '', addresses: [], orders: [], ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { name: '', phone: '', addresses: [], orders: [] };
  }
}

function write(data) {
  localStorage.setItem(KEY, JSON.stringify(data));
}

import { addressText } from './pricing.js';

function sameAddress(a, b) {
  return addressText(a).toLowerCase() === addressText(b).toLowerCase();
}

export const customer = {
  get: read,
  hasSaved() {
    const d = read();
    return Boolean(d.name || d.phone || d.addresses.length || d.orders.length);
  },
  saveContact(name, phone) {
    const d = read();
    d.name = name;
    d.phone = phone;
    write(d);
  },
  /**
   * Lưu địa chỉ (bỏ qua nếu trùng), đưa lên đầu danh sách. Tối đa 5 địa chỉ.
   * Địa chỉ chung cư: { type:'BUILDING', building, tower, apartment }; địa chỉ thường: { type:'ADDRESS', province, ward, street }.
   */
  saveAddress(addr) {
    const d = read();
    const rest = d.addresses.filter((a) => !sameAddress(a, addr));
    const label = addr.label || d.addresses.find((a) => sameAddress(a, addr))?.label || '';
    d.addresses = [{ ...addr, label }, ...rest].slice(0, 5);
    write(d);
  },
  removeAddress(index) {
    const d = read();
    d.addresses.splice(index, 1);
    write(d);
  },
  /** Ghi lại mã đơn gần đây để khách tra cứu nhanh. */
  rememberOrder(order) {
    const d = read();
    d.orders = [
      { id: order.order_id, phone: order.phone, total: order.total, at: order.created_at },
      ...d.orders.filter((o) => o.id !== order.order_id),
    ].slice(0, 10);
    write(d);
  },
  clear() {
    localStorage.removeItem(KEY);
  },
};
