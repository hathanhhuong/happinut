import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeTotals, validateVoucher, normalizePhone, isValidPhone, formatMoney, unitPrice } from '../src/pricing.js';

const products = [
  { id: 'a', name: 'Điều', price_250: 100000, price_500: 190000, sale_250: '', sale_500: 180000, stock_250: '', stock_500: 2, active: true },
  { id: 'b', name: 'Óc chó', price_250: 50000, price_500: 95000, sale_250: '', sale_500: '', stock_250: 0, stock_500: '', active: true },
  { id: 'off', name: 'Ngừng bán', price_250: 1, price_500: 1, active: 'FALSE' },
];
const settings = { ship_fee: 30000, freeship_threshold: 500000 };
const NOW = new Date('2026-12-25T10:00:00');

test('giá × số lượng, dùng giá sale khi có', () => {
  const t = computeTotals([{ id: 'a', size: '250', qty: 2 }, { id: 'a', size: '500', qty: 1 }], products, settings, null, NOW);
  assert.equal(t.subtotal, 2 * 100000 + 180000);
  assert.equal(t.shipping, 30000);
  assert.equal(t.total, 380000 + 30000);
  assert.equal(unitPrice(products[0], '500'), 180000);
});

test('đạt ngưỡng thì miễn phí ship', () => {
  const t = computeTotals([{ id: 'a', size: '250', qty: 5 }], products, settings, null, NOW);
  assert.equal(t.subtotal, 500000);
  assert.equal(t.shipping, 0);
  assert.equal(t.freeshipRemaining, 0);
});

test('giỏ trống thì không tính ship', () => {
  const t = computeTotals([], products, settings, null, NOW);
  assert.equal(t.total, 0);
});

test('voucher FIXED: giảm đúng số tiền, cần đủ min_order', () => {
  const v = { code: 'GIAM30K', type: 'FIXED', value: 30000, min_order: 300000, active: true };
  const low = computeTotals([{ id: 'a', size: '250', qty: 2 }], products, settings, v, NOW);
  assert.equal(low.discount, 0);
  assert.equal(low.voucher, null);
  assert.match(low.voucherMessage, /300\.000₫/);
  const ok = computeTotals([{ id: 'a', size: '250', qty: 3 }], products, settings, v, NOW);
  assert.equal(ok.discount, 30000);
  assert.equal(ok.total, 300000 + 30000 - 30000);
});

test('voucher FIXED không giảm quá tiền hàng', () => {
  const v = { code: 'BIG', type: 'FIXED', value: 999999, min_order: 0, active: true };
  const t = computeTotals([{ id: 'b', size: '500', qty: 1 }], products, settings, v, NOW);
  assert.equal(t.discount, 95000);
  assert.equal(t.total, 30000);
});

test('FREESHIP: giảm bằng phí ship; đơn đã freeship thì giảm 0', () => {
  const v = { code: 'FREESHIP', type: 'FREESHIP', min_order: 200000, active: true };
  const t1 = computeTotals([{ id: 'a', size: '250', qty: 2 }], products, settings, v, NOW);
  assert.equal(t1.discount, 30000);
  assert.equal(t1.total, 200000);
  const t2 = computeTotals([{ id: 'a', size: '250', qty: 5 }], products, settings, v, NOW);
  assert.equal(t2.discount, 0);
  assert.equal(t2.voucher, 'FREESHIP');
  assert.match(t2.voucherMessage, /miễn phí ship sẵn/);
});

test('voucher hết hạn / chưa tới ngày / hết lượt / tắt', () => {
  const base = { code: 'X', type: 'FIXED', value: 1000, min_order: 0, active: true };
  assert.match(validateVoucher({ ...base, end_date: '2026-12-24' }, 100, NOW).message, /hết hạn/);
  assert.ok(validateVoucher({ ...base, end_date: '2026-12-25' }, 100, NOW).ok, 'ngày cuối vẫn dùng được');
  assert.match(validateVoucher({ ...base, start_date: '2026-12-26' }, 100, NOW).message, /chưa đến/);
  assert.match(validateVoucher({ ...base, max_uses: 5, used_count: 5 }, 100, NOW).message, /hết lượt/);
  assert.ok(validateVoucher({ ...base, max_uses: '', used_count: 999 }, 100, NOW).ok, 'max_uses trống = không giới hạn');
  assert.match(validateVoucher({ ...base, active: false }, 100, NOW).message, /ngừng/);
  assert.match(validateVoucher({ ...base, type: 'PERCENT' }, 100, NOW).message, /không hợp lệ/);
});

test('kiểm tra tồn kho, sản phẩm ngừng bán, số lượng bất thường', () => {
  const t = computeTotals([
    { id: 'a', size: '500', qty: 3 },
    { id: 'b', size: '250', qty: 1 },
    { id: 'off', size: '250', qty: 1 },
    { id: 'a', size: '250', qty: 0 },
    { id: 'a', size: '1000', qty: 1 },
  ], products, settings, null, NOW);
  assert.equal(t.items.length, 0);
  assert.equal(t.errors.length, 5);
  assert.match(t.errors[0], /chỉ còn 2/);
  assert.match(t.errors[1], /hết hàng/);
});

test('số điện thoại', () => {
  assert.equal(normalizePhone('+84 912 345 678'), '0912345678');
  assert.equal(normalizePhone('912345678'), '0912345678');
  assert.ok(isValidPhone('0912.345.678'));
  assert.ok(!isValidPhone('0212345678'));
  assert.ok(!isValidPhone('09123'));
});

test('định dạng tiền', () => {
  assert.equal(formatMoney(1234567), '1.234.567₫');
  assert.equal(formatMoney(0), '0₫');
});
