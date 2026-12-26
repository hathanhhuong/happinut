import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboard, customers, report, groupOf } from '../src/admin/stats.js';

const TODAY = '2026-12-26';
const orders = [
  { order_id: 'A', status: 'Chờ xác nhận', phone: '0912345678', name: 'An', created_at: '2026-12-26T03:00:00Z', subtotal: 100000, discount: 0, total: 125000 },
  { order_id: 'B', status: 'Mới', phone: '0912345678', name: 'An', created_at: '2026-12-20T03:00:00Z', subtotal: 50000, total: 75000 },
  { order_id: 'C', status: 'Đã xác nhận', delivery_date: '2026-12-26', phone: '0987654321', name: 'Bình', created_at: '2026-12-25T03:00:00Z', subtotal: 200000, total: 200000 },
  { order_id: 'D', status: 'Đang giao', delivery_date: '2026-12-27', phone: '0987654321', created_at: '2026-12-25T03:00:00Z', subtotal: 1, total: 1 },
  { order_id: 'E', status: 'Hoàn tất', delivery_date: '2026-12-26', phone: '+84912345678', name: 'An Nguyễn', created_at: '2026-12-25T01:00:00Z', subtotal: 350000, discount: 21000, shipping: 0, total: 329000, cost: 200000,
    items: [{ id: 'dieu', name: 'Điều', size: '500', qty: 1, line: 240000, grams: 500 }, { id: 'mix', name: 'Mix', size: '250', qty: 1, line: 110000, grams: 250 }] },
  { order_id: 'F', status: 'Hoàn tất', delivery_date: '2026-12-10', phone: '0987654321', name: 'Bình', created_at: '2026-12-09T01:00:00Z', subtotal: 240000, discount: 0, shipping: 25000, total: 265000, cost: 140000,
    items: [{ id: 'dieu', name: 'Điều', size: '500', qty: 1, line: 240000, grams: 500 }] },
  { order_id: 'G', status: 'Hoàn tất', delivery_date: '2026-11-30', phone: '0987654321', created_at: '2026-11-29T01:00:00Z', subtotal: 100000, total: 100000, cost: 50000, items: [] },
  { order_id: 'H', status: 'Huỷ', phone: '0911111111', name: 'Chi', created_at: '2026-12-26T05:00:00Z', subtotal: 999999, total: 999999 },
];
const products = [
  { id: 'dieu', name: 'Điều', stock_g: 500, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 280000, active: true },
  { id: 'mix', name: 'Mix', stock_g: 3000, low_stock_g: 1000, reorder_g: 5000, cost_per_kg: 270000, active: true },
  { id: 'chia', name: 'Chia', stock_g: '', low_stock_g: 1000, active: true },
  { id: 'off', name: 'Ẩn', stock_g: 0, low_stock_g: 1000, active: false },
];

test('tổng quan: đếm việc cần làm, doanh thu chỉ tính đơn Hoàn tất, hàng sắp hết', () => {
  const d = dashboard(orders, products, TODAY);
  assert.equal(d.pending, 2, 'gồm cả trạng thái cũ "Mới"');
  assert.equal(d.toPrepare, 1);
  assert.equal(d.shipping, 1);
  assert.equal(d.deliverToday, 1);
  assert.equal(d.revenueToday, 329000);
  assert.equal(d.revenueMonth, 329000 + 240000);
  assert.equal(d.ordersMonth, 2);
  assert.deepEqual(d.lowStock.map((x) => x.id), ['dieu']);
  assert.equal(d.reorderCost, Math.round(4.5 * 280000));
});

test('nhóm đơn', () => {
  assert.deepEqual(orders.map(groupOf), ['confirm', 'confirm', 'deliver', 'deliver', 'done', 'done', 'done', 'cancel']);
});

test('khách hàng gộp theo SĐT (kể cả +84), tổng chi chỉ tính đơn hoàn tất', () => {
  const list = customers(orders);
  const an = list.find((c) => c.phone === '0912345678');
  assert.equal(an.ids.length, 3);
  assert.equal(an.orders, 3);
  assert.equal(an.spent, 329000);
  assert.equal(an.name, 'An', 'tên theo đơn mới nhất');
  assert.equal(list.find((c) => c.phone === '0911111111').orders, 0);
});

test('báo cáo theo ngày/tháng, giá trị đơn TB, lãi gộp, top sản phẩm', () => {
  const r = report(orders, { from: '2026-12-01', to: '2026-12-31' });
  assert.equal(r.total.orders, 2);
  assert.equal(r.total.revenue, 329000 + 240000);
  assert.equal(r.total.aov, Math.round(569000 / 2));
  assert.equal(r.total.margin, 569000 - 340000);
  assert.deepEqual(r.rows.map((x) => x.key), ['2026-12-26', '2026-12-10']);
  assert.equal(r.top[0].id, 'dieu');
  assert.equal(r.top[0].grams, 1000);
  const m = report(orders, { by: 'month' });
  assert.deepEqual(m.rows.map((x) => [x.key, x.orders]), [['2026-12', 2], ['2026-11', 1]]);
});

test('báo cáo: đơn chưa hoàn tất hiện ở mục đang xử lý, không tính doanh thu', () => {
  const orders = [
    { status: 'Đã xác nhận', subtotal: 200000, discount: 0, delivery_date: '2026-12-27' },
    { status: 'Chờ xác nhận', subtotal: 408000, discount: 30000 },
    { status: 'Huỷ', subtotal: 999000, discount: 0 },
    { status: 'Hoàn tất', subtotal: 100000, discount: 0, cost: 0, delivery_date: '2026-12-26' },
  ];
  const r = report(orders, {});
  assert.equal(r.total.orders, 1);
  assert.equal(r.total.revenue, 100000);
  assert.deepEqual(r.pending, { orders: 2, revenue: 578000 });
  assert.equal(r.noCost, 1);
});
