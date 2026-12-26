import { initLayout, totalsHtml, offerHtml, voucherHtml, bindVoucher, currentTotals, setAddressProvider } from '../ui/layout.js';
import { esc, productImage, toast } from '../ui/components.js';
import { placeOrder } from '../api.js';
import { cart } from '../cart.js';
import { customer } from '../customer.js';
import { addressText, buildingZones, formatMoney, isBuilding, isTrue, isValidPhone, normalizePhone, num, validateCustomer } from '../pricing.js';
import provinces from '../data/vn-address.json';

const catalog = await initLayout('');
const root = document.getElementById('checkout');
const saved = customer.get();
const buildings = buildingZones(catalog.zones);
// Mỗi lần mở trang thanh toán = 1 mã yêu cầu; gửi lại (mạng chập chờn, bấm 2 lần) không tạo đơn trùng
const requestId = crypto.randomUUID();

// Nơi giao đang chọn: { kind: 'saved', index } | { kind: 'building', id } | { kind: 'other' } | null
let choice = saved.addresses.length ? { kind: 'saved', index: 0 } : null;
let submitting = false;

// ---------- Địa chỉ ----------
function provinceOptions(selected) {
  return '<option value="">— Chọn Tỉnh/Thành phố —</option>' +
    provinces.map((p) => `<option ${p.n === selected ? 'selected' : ''}>${esc(p.n)}</option>`).join('');
}

function wardsOf(province) {
  return provinces.find((p) => p.n === province)?.w || [];
}

const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
const bare = (s) => fold(s).replace(/^(phuong|xa|dac khu) /, '');

/** Tìm đúng tên phường/xã từ chữ khách gõ ("ba dinh" → "Phường Ba Đình"). Trả về '' nếu không xác định được. */
function matchWard(province, input) {
  const list = wardsOf(province);
  if (list.includes(input)) return input;
  const q = fold(input);
  const exact = list.filter((w) => fold(w) === q);
  if (exact.length === 1) return exact[0];
  const byBare = list.filter((w) => bare(w) === bare(input));
  return byBare.length === 1 ? byBare[0] : '';
}

/** Địa chỉ hiện tại để tính phí ship (đọc từ form). */
function currentAddress() {
  const f = document.getElementById('form')?.elements;
  if (!choice) return null;
  if (choice.kind === 'saved') return saved.addresses[choice.index] || null;
  if (choice.kind === 'building') {
    const z = buildings.find((b) => String(b.id) === choice.id);
    return z ? { type: 'BUILDING', building: z.name, tower: f?.tower?.value.trim() || '', apartment: f?.apartment?.value.trim() || '' } : null;
  }
  if (!f?.province?.value) return null;
  const province = f.province.value;
  return { type: 'ADDRESS', province, ward: matchWard(province, f.ward.value.trim()) || f.ward.value.trim(), street: f.street.value.trim() };
}
setAddressProvider(currentAddress);

function zoneNote(z) {
  const free = num(z.ship_fee) === 0;
  return [isTrue(z.door_delivery) ? 'Giao tận căn hộ' : '', free ? 'Miễn phí ship' : `Ship ${formatMoney(z.ship_fee)}`].filter(Boolean).join(' · ');
}

function addressSectionHtml() {
  const savedList = saved.addresses.map((a, i) => `
    <label class="addr-opt">
      <input type="radio" name="where" value="saved:${i}" ${choice?.kind === 'saved' && choice.index === i ? 'checked' : ''} />
      <span><b>${esc(a.label || (isBuilding(a) ? a.building : 'Địa chỉ ' + (i + 1)))}</b><br />${esc(addressText(a))}</span>
      <button type="button" class="link-btn" data-del-addr="${i}" aria-label="Xoá địa chỉ này">Xoá</button>
    </label>`).join('');
  const chips = buildings.map((z) => `
    <label class="where-chip">
      <input type="radio" name="where" value="building:${esc(z.id)}" ${choice?.kind === 'building' && choice.id === String(z.id) ? 'checked' : ''} />
      <span><b>${esc(z.name)}</b><small>${esc(zoneNote(z))}</small></span>
    </label>`).join('');
  return `
    ${savedList ? `<p class="label">Địa chỉ đã lưu</p><div class="addr-list">${savedList}</div><p class="label">Hoặc giao tới</p>` : ''}
    <div class="where-chips">
      ${chips}
      <label class="where-chip">
        <input type="radio" name="where" value="other" ${choice?.kind === 'other' ? 'checked' : ''} />
        <span><b>Địa chỉ khác</b><small>Phí ship theo khu vực</small></span>
      </label>
    </div>
    <p class="err" id="where-err" hidden>Vui lòng chọn nơi giao hàng</p>

    <div class="addr-fields" data-for="building" ${choice?.kind === 'building' ? '' : 'hidden'}>
      <div class="row2">
        <label class="field"><span class="label">Tòa *</span><input name="tower" placeholder="VD: A, B2, T1" maxlength="20" autocomplete="off" /></label>
        <label class="field"><span class="label">Số căn hộ *</span><input name="apartment" placeholder="VD: 1205" maxlength="20" inputmode="numeric" autocomplete="off" /></label>
      </div>
    </div>

    <div class="addr-fields" data-for="other" ${choice?.kind === 'other' ? '' : 'hidden'}>
      <div class="row2">
        <label class="field"><span class="label">Tỉnh / Thành phố *</span>
          <select name="province">${provinceOptions('')}</select>
        </label>
        <label class="field"><span class="label">Phường / Xã *</span>
          <input name="ward" list="ward-list" placeholder="Chọn tỉnh trước, rồi gõ để tìm" autocomplete="off" disabled />
          <datalist id="ward-list"></datalist>
        </label>
      </div>
      <label class="field"><span class="label">Số nhà, tên đường / thôn, xóm *</span>
        <input name="street" placeholder="VD: 12 ngõ 34 Nguyễn Trãi" autocomplete="street-address" />
      </label>
    </div>

    <div class="row2 save-row" ${choice && choice.kind !== 'saved' ? '' : 'hidden'}>
      <label class="check"><input type="checkbox" name="saveAddr" checked /> Lưu địa chỉ này cho lần sau</label>
      <label class="field inline"><input name="addrLabel" placeholder="Tên gợi nhớ: Nhà, Công ty…" maxlength="30" /></label>
    </div>`;
}

// ---------- Tóm tắt đơn ----------
function summaryHtml() {
  const t = currentTotals();
  const byId = Object.fromEntries(catalog.products.map((p) => [String(p.id), p]));
  const lines = t.items.map((i) => `
    <li class="line">
      <span class="line-img">${productImage(byId[i.id], 'sm')}<span class="line-qty">${i.qty}</span></span>
      <div class="line-info"><span class="line-name">${esc(i.name)}</span><span class="line-size">Gói ${i.size}g · ${formatMoney(i.unit)}</span></div>
      <span class="line-price">${formatMoney(i.line)}</span>
    </li>`).join('');
  return `
    <h2>Đơn hàng (${cart.count()} gói)</h2>
    ${t.errors.length ? `<div class="alert">${t.errors.map(esc).join('<br />')}<br /><a href="#" data-open-cart>Sửa giỏ hàng</a></div>` : ''}
    <ul class="lines">${lines}</ul>
    ${offerHtml(t)}
    ${totalsHtml(t)}
    ${voucherHtml(t)}`;
}

function render() {
  if (!cart.items().length) {
    root.innerHTML = '<div class="empty"><p>Giỏ hàng đang trống.</p><a class="btn" href="shop.html">Chọn sản phẩm</a></div>';
    return;
  }
  // Lưu ý: phần tóm tắt (có form voucher) phải nằm NGOÀI form đặt hàng — HTML không cho form lồng nhau.
  root.innerHTML = `
    <div class="checkout">
    <form class="checkout-main" id="form" novalidate>
      <section class="panel">
        <h2>Người nhận</h2>
        <div class="row2">
          <label class="field"><span class="label">Họ tên *</span>
            <input name="name" value="${esc(saved.name)}" autocomplete="name" maxlength="60" />
          </label>
          <label class="field"><span class="label">Số điện thoại *</span>
            <input name="phone" value="${esc(saved.phone)}" type="tel" inputmode="tel" autocomplete="tel" placeholder="09xx xxx xxx" />
          </label>
        </div>
      </section>

      <section class="panel">
        <h2>Giao tới đâu?</h2>
        <div id="address">${addressSectionHtml()}</div>
        <label class="field"><span class="label">Ghi chú (không bắt buộc)</span>
          <textarea name="note" rows="2" maxlength="300" placeholder="VD: gọi trước khi giao, gửi bảo vệ…"></textarea>
        </label>
      </section>

      <section class="panel">
        <h2>Thanh toán</h2>
        <label class="pay-opt"><input type="radio" name="payment" value="COD" checked />
          <span><b>Thanh toán khi nhận hàng (COD)</b><br /><span class="muted">Trả tiền mặt khi nhận</span></span></label>
        <label class="pay-opt"><input type="radio" name="payment" value="BANK" />
          <span><b>Chuyển khoản qua mã QR</b><br /><span class="muted">Quét mã QR sau khi đặt, đã có sẵn số tiền và nội dung</span></span></label>
      </section>

      <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true" />

      <p class="privacy">
        🔒 Không cần tạo tài khoản. Chúng tôi chỉ dùng thông tin này để giao hàng.
        <label class="check"><input type="checkbox" name="remember" checked /> Ghi nhớ thông tin trên thiết bị này để lần sau không phải nhập lại</label>
        ${customer.hasSaved() ? '<button type="button" class="link-btn" data-forget>Xoá thông tin đã lưu trên thiết bị này</button>' : ''}
      </p>
    </form>

    <aside class="checkout-side panel">
      <div id="summary">${summaryHtml()}</div>
      <div class="checkout-submit">
        <p class="form-error" id="form-error" role="alert"></p>
        <button class="btn btn-lg btn-block" type="submit" form="form" id="submit">Đặt hàng · ${formatMoney(currentTotals().total)}</button>
      </div>
    </aside>
    </div>`;
}

function refreshSummary() {
  const s = document.getElementById('summary');
  if (!s || !cart.items().length) return render();
  s.innerHTML = summaryHtml();
  const btn = document.getElementById('submit');
  if (!submitting) btn.textContent = `Đặt hàng · ${formatMoney(currentTotals().total)}`;
}

function showChoice() {
  const box = document.getElementById('address');
  box.querySelectorAll('.addr-fields').forEach((el) => { el.hidden = el.dataset.for !== choice?.kind; });
  box.querySelector('.save-row').hidden = !choice || choice.kind === 'saved';
  document.getElementById('where-err').hidden = true;
  refreshSummary();
}

// ---------- Kiểm tra & gửi ----------
function fieldError(input, msg) {
  input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  let el = input.closest('.field')?.querySelector('.err');
  if (!el && msg) {
    el = document.createElement('span');
    el.className = 'err';
    input.closest('.field')?.appendChild(el);
  }
  if (el) el.textContent = msg || '';
}

function validate(form) {
  const f = form.elements;
  let ok = true;
  const check = (input, msg) => { fieldError(input, msg); if (msg) ok = false; };
  check(f.name, f.name.value.trim() ? '' : 'Vui lòng nhập họ tên');
  check(f.phone, isValidPhone(f.phone.value) ? '' : 'Số điện thoại chưa đúng (VD: 0912 345 678)');
  if (!choice) {
    document.getElementById('where-err').hidden = false;
    ok = false;
  } else if (choice.kind === 'building') {
    check(f.tower, f.tower.value.trim() ? '' : 'Nhập tòa');
    check(f.apartment, f.apartment.value.trim() ? '' : 'Nhập số căn hộ');
  } else if (choice.kind === 'other') {
    check(f.province, f.province.value ? '' : 'Chọn tỉnh/thành phố');
    const raw = f.ward.value.trim();
    const ward = raw ? matchWard(f.province.value, raw) : '';
    if (ward) f.ward.value = ward;
    check(f.ward, !raw ? 'Chọn phường/xã' : ward ? '' : 'Không tìm thấy phường/xã này trong tỉnh đã chọn — chọn từ danh sách gợi ý');
    check(f.street, f.street.value.trim() ? '' : 'Nhập số nhà, tên đường');
  }
  if (!ok) (form.querySelector('[aria-invalid="true"]') || document.getElementById('address'))?.focus?.();
  return ok;
}

root.addEventListener('input', (e) => {
  if (e.target.getAttribute('aria-invalid') === 'true') fieldError(e.target, '');
});

root.addEventListener('change', (e) => {
  const t = e.target;
  if (t.getAttribute('aria-invalid') === 'true') fieldError(t, '');
  if (t.name === 'where') {
    const [kind, val] = t.value.split(':');
    choice = kind === 'saved' ? { kind, index: Number(val) } : kind === 'building' ? { kind, id: val } : { kind: 'other' };
    showChoice();
    const first = root.querySelector(`.addr-fields[data-for="${choice.kind}"] input, .addr-fields[data-for="${choice.kind}"] select`);
    if (first && choice.kind !== 'saved') first.focus();
  }
  if (t.name === 'province') {
    const ward = t.form.elements.ward;
    ward.value = '';
    ward.disabled = !t.value;
    document.getElementById('ward-list').innerHTML = wardsOf(t.value).map((w) => `<option value="${esc(w)}">`).join('');
    if (t.value) ward.focus();
    refreshSummary();
  }
  if (t.name === 'ward' && t.value) {
    const w = matchWard(t.form.elements.province.value, t.value);
    if (w) t.value = w;
    refreshSummary();
  }
});

root.addEventListener('click', (e) => {
  const del = e.target.closest('[data-del-addr]');
  if (del) {
    e.preventDefault();
    const i = Number(del.dataset.delAddr);
    customer.removeAddress(i);
    saved.addresses.splice(i, 1);
    choice = saved.addresses.length ? { kind: 'saved', index: 0 } : null;
    render();
  }
  if (e.target.closest('[data-forget]')) {
    customer.clear();
    Object.assign(saved, { name: '', phone: '', addresses: [], orders: [] });
    choice = null;
    render();
    toast('Đã xoá thông tin lưu trên thiết bị này');
  }
  if (e.target.closest('[data-open-cart]')) {
    e.preventDefault();
    document.querySelector('.cart-btn').click();
  }
});

root.addEventListener('submit', async (e) => {
  const form = e.target.closest('#form');
  if (!form) return; // form voucher tự xử lý
  e.preventDefault();
  if (submitting) return;
  const errBox = document.getElementById('form-error');
  errBox.textContent = '';
  if (!validate(form)) return;

  const f = form.elements;
  const addr = currentAddress();
  const c = { name: f.name.value.trim(), phone: normalizePhone(f.phone.value), note: f.note.value.trim(), ...addr };
  const t = currentTotals(addr);
  if (t.errors.length) { errBox.textContent = t.errors.join('. '); return; }
  if (t.zoneError) { errBox.textContent = t.zoneError; return; }
  const custErr = validateCustomer(c);
  if (custErr) { errBox.textContent = custErr; return; }

  const payload = {
    customer: c,
    items: cart.items(),
    voucher: cart.voucher()?.code || '',
    payment: f.payment.value,
    request_id: requestId,
    website: f.website.value, // bẫy bot spam
  };

  const btn = document.getElementById('submit');
  submitting = true;
  btn.disabled = true;
  btn.textContent = 'Đang gửi đơn…';
  try {
    const res = await placeOrder(payload);
    if (!res.ok) {
      if (res.code === 'VOUCHER') {
        cart.setVoucher(null);
        errBox.textContent = `${res.message}. Mã đã được gỡ khỏi đơn, bạn có thể bấm Đặt hàng lại.`;
      } else {
        errBox.textContent = res.message || 'Đặt hàng không thành công, vui lòng thử lại.';
      }
      return;
    }
    if (f.remember.checked) {
      customer.saveContact(c.name, c.phone);
      if (choice.kind === 'saved' || f.saveAddr.checked) {
        const { type, building, tower, apartment, province, ward, street } = addr;
        customer.saveAddress({ type, building, tower, apartment, province, ward, street, label: f.addrLabel?.value.trim() || addr.label || '' });
      }
    }
    customer.rememberOrder(res.order);
    sessionStorage.setItem('hn_last_order', JSON.stringify(res.order));
    cart.clear();
    location.href = `success.html?id=${encodeURIComponent(res.order.order_id)}`;
  } catch (err) {
    errBox.textContent = 'Lỗi kết nối: ' + err.message + '. Bấm Đặt hàng lại — đơn sẽ không bị tạo trùng.';
  } finally {
    submitting = false;
    btn.disabled = false;
    if (document.getElementById('submit')) btn.textContent = `Đặt hàng · ${formatMoney(currentTotals().total)}`;
  }
});

bindVoucher(root);
window.addEventListener('cart:change', refreshSummary);
render();
