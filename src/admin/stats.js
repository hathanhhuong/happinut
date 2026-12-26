// Tính số liệu cho Admin Dashboard từ danh sách đơn & sản phẩm (không gọi server).
import { normalizeStatus, normalizePhone, num, stockGrams } from '../pricing.js';

export const GROUPS = [
  { key: 'confirm', label: 'Cần xác nhận', statuses: ['Chờ xác nhận'] },
  { key: 'deliver', label: 'Chuẩn bị & giao', statuses: ['Đã xác nhận', 'Đã chuẩn bị', 'Đang giao'] },
  { key: 'done', label: 'Hoàn tất', statuses: ['Hoàn tất'] },
  { key: 'cancel', label: 'Đã huỷ', statuses: ['Huỷ'] },
];

export function groupOf(order) {
  const s = normalizeStatus(order.status);
  return GROUPS.find((g) => g.statuses.includes(s))?.key || 'confirm';
}

/** Ngày theo giờ máy (yyyy-mm-dd). */
export function dayKey(x) {
  const d = x instanceof Date ? x : new Date(x);
  if (isNaN(d)) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Ngày ghi nhận doanh thu: ngày giao (nếu có), không thì ngày đặt. */
export function revenueDay(o) {
  return o.delivery_date || dayKey(o.created_at);
}

/** Tiền hàng thực thu (không gồm phí ship). */
export function goodsRevenue(o) {
  return num(o.subtotal) - num(o.discount);
}

export function dashboard(orders, products, today = dayKey(new Date())) {
  const month = today.slice(0, 7);
  const out = { pending: 0, toPrepare: 0, shipping: 0, deliverToday: 0, revenueToday: 0, revenueMonth: 0, ordersMonth: 0, lowStock: [], reorderCost: 0 };
  for (const o of orders) {
    const s = normalizeStatus(o.status);
    if (s === 'Chờ xác nhận') out.pending++;
    if (s === 'Đã xác nhận' || s === 'Đã chuẩn bị') out.toPrepare++;
    if (s === 'Đang giao') out.shipping++;
    if (['Đã xác nhận', 'Đã chuẩn bị', 'Đang giao'].includes(s) && o.delivery_date && o.delivery_date <= today) out.deliverToday++;
    if (s === 'Hoàn tất') {
      const d = revenueDay(o);
      if (d === today) out.revenueToday += goodsRevenue(o);
      if (d.startsWith(month)) { out.revenueMonth += goodsRevenue(o); out.ordersMonth++; }
    }
  }
  for (const p of products) {
    const st = stockGrams(p);
    if (st === null || p.active === false || String(p.active).toUpperCase() === 'FALSE') continue;
    const low = num(p.low_stock_g);
    if (low > 0 && st < low) out.lowStock.push({ id: p.id, name: p.name, stock: st, low });
    const target = num(p.reorder_g);
    if (low > 0 && st < low && target > st) out.reorderCost += ((target - st) / 1000) * num(p.cost_per_kg);
  }
  out.lowStock.sort((a, b) => a.stock / a.low - b.stock / b.low);
  out.reorderCost = Math.round(out.reorderCost);
  return out;
}

/** Khách hàng tổng hợp theo số điện thoại. orders: mới nhất trước. */
export function customers(orders) {
  const map = new Map();
  for (const o of orders) {
    const phone = normalizePhone(o.phone);
    if (!phone) continue;
    let c = map.get(phone);
    if (!c) {
      c = { phone, name: o.name, address: o.address, orders: 0, done: 0, spent: 0, last: o.created_at, ids: [] };
      map.set(phone, c);
    }
    c.ids.push(o.order_id);
    if (normalizeStatus(o.status) !== 'Huỷ') c.orders++;
    if (normalizeStatus(o.status) === 'Hoàn tất') { c.done++; c.spent += num(o.total); }
    if (new Date(o.created_at) > new Date(c.last)) { c.last = o.created_at; c.name = o.name; c.address = o.address; }
  }
  return [...map.values()].sort((a, b) => new Date(b.last) - new Date(a.last));
}

/**
 * Báo cáo các đơn Hoàn tất trong khoảng [from, to] (yyyy-mm-dd, bỏ trống = không giới hạn).
 * by: 'day' | 'month'
 */
export function report(orders, { from = '', to = '', by = 'day' } = {}) {
  const done = orders.filter((o) => {
    if (normalizeStatus(o.status) !== 'Hoàn tất') return false;
    const d = revenueDay(o);
    return (!from || d >= from) && (!to || d <= to);
  });
  const rows = new Map();
  const total = { orders: 0, revenue: 0, discount: 0, shipping: 0, cost: 0 };
  const top = new Map();
  for (const o of done) {
    const key = by === 'month' ? revenueDay(o).slice(0, 7) : revenueDay(o);
    const r = rows.get(key) || { key, orders: 0, revenue: 0, discount: 0, shipping: 0, cost: 0 };
    for (const t of [r, total]) {
      t.orders++;
      t.revenue += goodsRevenue(o);
      t.discount += num(o.discount);
      t.shipping += num(o.shipping);
      t.cost += num(o.cost);
    }
    rows.set(key, r);
    for (const i of o.items || []) {
      const k = i.id || i.name;
      const p = top.get(k) || { id: i.id, name: i.name, qty: 0, grams: 0, revenue: 0 };
      p.qty += num(i.qty);
      p.grams += num(i.grams) || num(i.size) * num(i.qty);
      p.revenue += num(i.line);
      top.set(k, p);
    }
  }
  const finish = (r) => ({ ...r, aov: r.orders ? Math.round(r.revenue / r.orders) : 0, margin: r.revenue - r.cost });
  // Đơn chưa giao xong (không lọc theo ngày): tiền sẽ vào doanh thu khi chuyển sang "Hoàn tất"
  const open = orders.filter((o) => !['Hoàn tất', 'Huỷ'].includes(normalizeStatus(o.status)));
  const pending = { orders: open.length, revenue: open.reduce((s, o) => s + goodsRevenue(o), 0) };
  const noCost = done.filter((o) => !num(o.cost)).length;
  return {
    pending,
    noCost,
    rows: [...rows.values()].sort((a, b) => b.key.localeCompare(a.key)).map(finish),
    total: finish(total),
    top: [...top.values()].sort((a, b) => b.revenue - a.revenue),
  };
}
