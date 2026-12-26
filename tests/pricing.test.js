import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTotals, validateVoucher, voucherDiscount, normalizePhone, isValidPhone, formatMoney, unitPrice,
  resolveZone, availablePacks, indexProducts, validateCustomer, addressText, normalizeStatus, formatGrams,
} from '../src/pricing.js';
import { DEMO_ZONES } from '../src/demo-data.js';

const products = [
  { id: 'a', name: 'Điều', price_250: 100000, price_500: 190000, sale_250: '', sale_500: 180000, stock_g: '', active: true },
  { id: 'b', name: 'Óc chó', price_250: 50000, price_500: 95000, sale_250: '', sale_500: '', stock_g: 1200, active: true },
  { id: 'c', name: 'Mắc ca', price_250: 175000, price_500: 350000, stock_g: 400, active: true },
  { id: 'd', name: 'Hạt mix', price_250: 175000, price_500: 340000, stock_g: '', active: true },
  { id: 'combo', name: 'Combo', price_250: '', price_500: 150000, combo_items: 'b:250, c:250', active: true },
  { id: 'off', name: 'Ngừng bán', price_250: 1, price_500: 1, active: 'FALSE' },
];
const zones = DEMO_ZONES;
const settings = { ship_fee: 30000 };
const NOW = new Date('2026-12-25T10:00:00');
const GIAM6 = { code: 'GIAM6', type: 'PERCENT', value: 6, min_order: 350000, active: true, auto: true };
const FREESHIP = { code: 'FREESHIP', type: 'FREESHIP', min_order: 200000, active: true };
const GIAM30K = { code: 'GIAM30K', type: 'FIXED', value: 30000, min_order: 300000, active: true };

const building = (b = 'Golden An Khánh') => ({ type: 'BUILDING', building: b, tower: 'A', apartment: '1205' });
const hanoi = { type: 'ADDRESS', province: 'Thành phố Hà Nội', ward: 'Phường Ba Đình', street: '1 Phố Huế' };
const nearWard = { type: 'ADDRESS', province: 'Thành phố Hà Nội', ward: 'xa an khanh', street: 'Ngõ 5' };
const hcm = { type: 'ADDRESS', province: 'Thành phố Hồ Chí Minh', ward: 'Phường Bến Thành', street: '2 Lê Lợi' };
const calc = (lines, extra = {}) => computeTotals(lines, products, { zones, settings, now: NOW, vouchers: [GIAM6], ...extra });

test('giá × số lượng, dùng giá sale khi rẻ hơn', () => {
  const t = calc([{ id: 'a', size: '250', qty: 2 }, { id: 'a', size: '500', qty: 1 }]);
  assert.equal(t.subtotal, 2 * 100000 + 180000);
  assert.equal(unitPrice(products[0], '500'), 180000);
  assert.equal(t.shippingKnown, false, 'chưa có địa chỉ thì chưa tính ship');
  assert.equal(t.total, 380000 - 22000);
});

test('vùng giao: 3 chung cư, phường gần, Hà Nội, tỉnh khác', () => {
  for (const b of ['Thăng Long Victory', 'golden an khanh', 'MoonLight An Lạc']) {
    const z = resolveZone(building(b), zones, settings);
    assert.equal(z.type, 'BUILDING', b);
  }
  assert.equal(resolveZone(building('Chung cư lạ'), zones, settings), null);
  assert.equal(resolveZone(nearWard, zones, settings).id, 'GAN');
  assert.equal(resolveZone(hanoi, zones, settings).id, 'HN');
  assert.equal(resolveZone(hcm, zones, settings).id, 'KHAC');
  assert.equal(resolveZone(hcm, [], { ship_fee: 30000 }).ship_fee, 30000, 'chưa có Delivery_Zones thì dùng Settings');
});

test('phí ship theo vùng', () => {
  const line = [{ id: 'a', size: '250', qty: 1 }];
  assert.equal(calc(line, { address: building() }).shipping, 0);
  assert.equal(calc(line, { address: nearWard }).shipping, 0);
  const hn = calc(line, { address: hanoi });
  assert.equal(hn.shipping, 25000);
  assert.equal(hn.freeshipRemaining, 400000);
  const hnBig = calc([{ id: 'a', size: '250', qty: 5 }], { address: hanoi });
  assert.equal(hnBig.shipping, 0, 'Hà Nội đơn từ 500k freeship');
  assert.equal(hnBig.shippingSaved, 25000);
  assert.equal(calc(line, { address: hcm }).shipping, 35000);
  assert.equal(calc([{ id: 'a', size: '250', qty: 5 }], { address: hcm }).shipping, 35000);
  assert.match(calc(line, { address: building('Chung cư lạ') }).zoneError, /chưa có/);
});

test('ví dụ trong plan: Golden An Khánh, giỏ 350k → giảm 21.000₫, ship 0, tổng 329.000₫', () => {
  const t = calc([{ id: 'd', size: '250', qty: 2 }], { address: building() });
  assert.equal(t.subtotal, 350000);
  assert.equal(t.discount, 21000);
  assert.equal(t.shipping, 0);
  assert.equal(t.total, 329000);
  assert.equal(t.savings, 21000);
  assert.equal(t.discountVoucher.code, 'GIAM6');
  assert.ok(t.discountVoucher.auto);
});

test('6% không áp dụng dưới 350k, có gợi ý mua thêm', () => {
  const t = calc([{ id: 'd', size: '250', qty: 1 }, { id: 'a', size: '250', qty: 1 }, { id: 'b', size: '250', qty: 1 }], { address: building() });
  assert.equal(t.subtotal, 325000);
  assert.equal(t.discount, 0);
  assert.deepEqual(t.nextOffer, { remaining: 25000, label: 'giảm 6%' });
});

test('6% cộng dồn với FREESHIP; tiết kiệm = giảm giá + ship được miễn', () => {
  const t = calc([{ id: 'a', size: '250', qty: 4 }], { address: hanoi, code: 'FREESHIP', codeVoucher: FREESHIP });
  assert.equal(t.subtotal, 400000);
  assert.equal(t.discount, 24000);
  assert.equal(t.shipping, 0);
  assert.equal(t.total, 376000);
  assert.equal(t.savings, 24000 + 25000);
  assert.equal(t.voucher, 'GIAM6+FREESHIP');
  assert.ok(t.codeInfo.applied);
});

test('chọn ưu đãi tốt nhất, không cộng 2 mã giảm tiền hàng', () => {
  const at400 = calc([{ id: 'a', size: '250', qty: 4 }], { address: building(), code: 'GIAM30K', codeVoucher: GIAM30K });
  assert.equal(at400.discount, 30000, '30k > 6% của 400k (24k)');
  assert.equal(at400.discountVoucher.code, 'GIAM30K');
  const at700 = calc([{ id: 'a', size: '250', qty: 7 }], { address: building(), code: 'GIAM30K', codeVoucher: GIAM30K });
  assert.equal(at700.discount, 42000, '6% của 700k (42k) > 30k');
  assert.equal(at700.codeInfo.ok, true);
  assert.equal(at700.codeInfo.applied, false);
  assert.match(at700.codeInfo.message, /tốt hơn/);
});

test('FREESHIP khi đơn đã freeship sẵn: hợp lệ nhưng không dùng', () => {
  const t = calc([{ id: 'a', size: '250', qty: 3 }], { address: building(), code: 'FREESHIP', codeVoucher: FREESHIP });
  assert.equal(t.codeInfo.ok, true);
  assert.equal(t.codeInfo.applied, false);
  assert.match(t.codeInfo.message, /miễn phí ship sẵn/);
  assert.equal(t.voucher, '');
});

test('mã không tồn tại / chưa đủ điều kiện', () => {
  const t = calc([{ id: 'a', size: '250', qty: 1 }], { code: 'abc', codeVoucher: null });
  assert.equal(t.codeInfo.ok, false);
  assert.match(t.codeInfo.message, /không tồn tại/);
  const low = calc([{ id: 'a', size: '250', qty: 2 }], { code: 'GIAM30K', codeVoucher: GIAM30K });
  assert.match(low.codeInfo.message, /còn thiếu 100\.000₫/);
});

test('PERCENT: làm tròn xuống 1.000₫ và giới hạn max_discount', () => {
  assert.equal(voucherDiscount({ type: 'PERCENT', value: 6 }, 359900), 21000);
  assert.equal(voucherDiscount({ type: 'PERCENT', value: 10, max_discount: 50000 }, 900000), 50000);
  assert.equal(voucherDiscount({ type: 'FIXED', value: 999999 }, 95000), 95000);
  assert.ok(validateVoucher({ code: 'P', type: 'PERCENT', value: 6, active: true }, 1, NOW).ok);
  assert.ok(!validateVoucher({ code: 'P', type: 'PERCENT', value: 150, active: true }, 1, NOW).ok);
});

test('voucher hết hạn / chưa tới ngày / hết lượt / tắt / sai loại', () => {
  const base = { code: 'X', type: 'FIXED', value: 1000, min_order: 0, active: true };
  assert.match(validateVoucher({ ...base, end_date: '2026-12-24' }, 100, NOW).message, /hết hạn/);
  assert.ok(validateVoucher({ ...base, end_date: '2026-12-25' }, 100, NOW).ok, 'ngày cuối vẫn dùng được');
  assert.match(validateVoucher({ ...base, start_date: '2026-12-26' }, 100, NOW).message, /chưa đến/);
  assert.match(validateVoucher({ ...base, max_uses: 5, used_count: 5 }, 100, NOW).message, /hết lượt/);
  assert.ok(validateVoucher({ ...base, max_uses: '', used_count: 999 }, 100, NOW).ok, 'max_uses trống = không giới hạn');
  assert.match(validateVoucher({ ...base, active: false }, 100, NOW).message, /ngừng/);
  assert.match(validateVoucher({ ...base, type: 'KHAC' }, 100, NOW).message, /không hợp lệ/);
  const expiredAuto = { ...GIAM6, end_date: '2026-01-01' };
  assert.equal(calc([{ id: 'd', size: '250', qty: 2 }], { vouchers: [expiredAuto] }).discount, 0);
});

test('tồn kho theo gram, dùng chung cho 2 size và combo', () => {
  const byId = indexProducts(products);
  assert.equal(availablePacks(products[1], '500', byId), 2, '1200g → 2 gói 500g');
  assert.equal(availablePacks(products[1], '250', byId), 4);
  assert.equal(availablePacks(products[0], '500', byId), null, 'stock_g trống = không giới hạn');
  assert.equal(availablePacks(products[4], '500', byId), 1, 'combo bị giới hạn bởi mắc ca 400g');

  const t = calc([{ id: 'b', size: '500', qty: 2 }, { id: 'b', size: '250', qty: 1 }]);
  assert.equal(t.items.length, 1);
  assert.match(t.errors[0], /hết hàng/, '1200g − 1000g = 200g, không đủ gói 250g');

  const combo = calc([{ id: 'combo', size: '500', qty: 1 }, { id: 'c', size: '250', qty: 1 }]);
  assert.deepEqual(combo.items[0].parts, [{ id: 'b', grams: 250 }, { id: 'c', grams: 250 }]);
  assert.equal(combo.items[0].grams, 500);
  assert.match(combo.errors[0], /Mắc ca 250g đã hết hàng/);
});

test('sản phẩm ngừng bán, size sai, số lượng bất thường', () => {
  const t = calc([
    { id: 'off', size: '250', qty: 1 },
    { id: 'a', size: '250', qty: 0 },
    { id: 'a', size: '1000', qty: 1 },
    { id: 'combo', size: '250', qty: 1 },
  ]);
  assert.equal(t.items.length, 0);
  assert.equal(t.errors.length, 4);
});

test('thông tin khách: chung cư hoặc địa chỉ thường', () => {
  const base = { name: 'An', phone: '0912345678' };
  assert.equal(validateCustomer({ ...base, ...building() }), '');
  assert.match(validateCustomer({ ...base, type: 'BUILDING', building: 'Golden An Khánh', tower: '', apartment: '1' }), /tòa/);
  assert.equal(validateCustomer({ ...base, ...hanoi }), '');
  assert.match(validateCustomer({ ...base, ...hanoi, street: '' }), /địa chỉ/);
  assert.equal(addressText(building()), 'Căn 1205, Tòa A, Golden An Khánh');
  assert.equal(addressText(hanoi), '1 Phố Huế, Phường Ba Đình, Thành phố Hà Nội');
});

test('số điện thoại, tiền, gram, trạng thái cũ', () => {
  assert.equal(normalizePhone('+84 912 345 678'), '0912345678');
  assert.equal(normalizePhone('912345678'), '0912345678');
  assert.ok(isValidPhone('0912.345.678'));
  assert.ok(!isValidPhone('0212345678'));
  assert.equal(formatMoney(1234567), '1.234.567₫');
  assert.equal(formatMoney(-5000), '-5.000₫');
  assert.equal(formatGrams(1500), '1,5kg');
  assert.equal(formatGrams(250), '250g');
  assert.equal(normalizeStatus('Mới'), 'Chờ xác nhận');
  assert.equal(normalizeStatus('Đang giao'), 'Đang giao');
});
