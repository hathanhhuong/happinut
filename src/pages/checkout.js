import { initLayout, totalsHtml, freeshipHtml, voucherHtml, bindVoucher, currentTotals } from '../ui/layout.js';
import { esc, productImage, toast } from '../ui/components.js';
import { placeOrder, validateCustomer } from '../api.js';
import { cart } from '../cart.js';
import { customer } from '../customer.js';
import { formatMoney, isValidPhone, normalizePhone } from '../pricing.js';
import provinces from '../data/vn-address.json';

const catalog = await initLayout('');
const root = document.getElementById('checkout');
const saved = customer.get();
// Địa chỉ đang chọn: số thứ tự trong sổ địa chỉ, hoặc 'new'
let addrChoice = saved.addresses.length ? 0 : 'new';
let submitting = false;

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

function savedAddressesHtml() {
  if (!saved.addresses.length) return '';
  const list = saved.addresses.map((a, i) => `
    <label class="addr-opt">
      <input type="radio" name="addrChoice" value="${i}" ${addrChoice === i ? 'checked' : ''} />
      <span><b>${esc(a.label || 'Địa chỉ ' + (i + 1))}</b><br />${esc(a.street)}, ${esc(a.ward)}, ${esc(a.province)}</span>
      <button type="button" class="link-btn" data-del-addr="${i}" aria-label="Xoá địa chỉ này">Xoá</button>
    </label>`).join('');
  return `<div class="addr-list">${list}
    <label class="addr-opt"><input type="radio" name="addrChoice" value="new" ${addrChoice === 'new' ? 'checked' : ''} /><span>+ Giao tới địa chỉ khác</span></label>
  </div>`;
}

function newAddressHtml() {
  return `<div class="new-addr" ${addrChoice === 'new' ? '' : 'hidden'}>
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
    <div class="row2">
      <label class="check"><input type="checkbox" name="saveAddr" checked /> Lưu địa chỉ này cho lần sau</label>
      <label class="field inline"><input name="addrLabel" placeholder="Tên gợi nhớ: Nhà, Công ty…" maxlength="30" /></label>
    </div>
  </div>`;
}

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
    ${freeshipHtml(t)}
    ${voucherHtml(t)}
    ${totalsHtml(t)}`;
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
      <div>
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
          <h2>Địa chỉ giao hàng</h2>
          ${savedAddressesHtml()}
          ${newAddressHtml()}
          <label class="field"><span class="label">Ghi chú cho shop</span>
            <textarea name="note" rows="2" maxlength="300" placeholder="VD: giao giờ hành chính, gọi trước khi giao…"></textarea>
          </label>
        </section>

        <section class="panel">
          <h2>Thanh toán</h2>
          <label class="pay-opt"><input type="radio" name="payment" value="COD" checked />
            <span><b>Thanh toán khi nhận hàng (COD)</b><br /><span class="muted">Trả tiền mặt cho shipper</span></span></label>
          <label class="pay-opt"><input type="radio" name="payment" value="BANK" />
            <span><b>Chuyển khoản qua mã QR</b><br /><span class="muted">Quét mã QR ngân hàng sau khi đặt, đã có sẵn số tiền và nội dung</span></span></label>
        </section>

        <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true" />

        <p class="privacy">
          🔒 Không cần tạo tài khoản. Chúng tôi chỉ dùng thông tin này để giao hàng.
          <label class="check"><input type="checkbox" name="remember" checked /> Ghi nhớ thông tin trên thiết bị này để lần sau không phải nhập lại</label>
          ${customer.hasSaved() ? '<button type="button" class="link-btn" data-forget>Xoá thông tin đã lưu trên thiết bị này</button>' : ''}
        </p>
      </div>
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
  if (!s) return render();
  if (!cart.items().length) return render();
  s.innerHTML = summaryHtml();
  document.getElementById('submit').textContent = `Đặt hàng · ${formatMoney(currentTotals().total)}`;
}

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

function collect(form) {
  const f = form.elements;
  let addr;
  if (addrChoice === 'new') {
    addr = { province: f.province.value.trim(), ward: f.ward.value.trim(), street: f.street.value.trim(), label: f.addrLabel.value.trim() };
  } else {
    addr = saved.addresses[addrChoice];
  }
  return {
    name: f.name.value.trim(),
    phone: normalizePhone(f.phone.value),
    note: f.note.value.trim(),
    ...addr,
  };
}

function validate(form, c) {
  const f = form.elements;
  let ok = true;
  const check = (input, msg) => { fieldError(input, msg); if (msg) ok = false; };
  check(f.name, c.name ? '' : 'Vui lòng nhập họ tên');
  check(f.phone, isValidPhone(c.phone) ? '' : 'Số điện thoại chưa đúng (VD: 0912 345 678)');
  if (addrChoice === 'new') {
    check(f.province, c.province ? '' : 'Chọn tỉnh/thành phố');
    const ward = c.ward ? matchWard(c.province, c.ward) : '';
    if (ward) { c.ward = ward; f.ward.value = ward; }
    check(f.ward, !c.ward ? 'Chọn phường/xã' : ward ? '' : 'Không tìm thấy phường/xã này trong tỉnh đã chọn — chọn từ danh sách gợi ý');
    check(f.street, c.street ? '' : 'Nhập số nhà, tên đường');
  }
  if (!ok) form.querySelector('[aria-invalid="true"]')?.focus();
  return ok;
}

// Khách sửa ô nào thì xoá lỗi của ô đó
root.addEventListener('input', (e) => {
  if (e.target.getAttribute('aria-invalid') === 'true') fieldError(e.target, '');
});

root.addEventListener('change', (e) => {
  const t = e.target;
  if (t.getAttribute('aria-invalid') === 'true') fieldError(t, '');
  if (t.name === 'ward' && t.value) {
    const w = matchWard(t.form.elements.province.value, t.value);
    if (w) t.value = w;
  }
  if (t.name === 'addrChoice') {
    addrChoice = t.value === 'new' ? 'new' : Number(t.value);
    root.querySelector('.new-addr').hidden = addrChoice !== 'new';
  }
  if (t.name === 'province') {
    const ward = t.form.elements.ward;
    ward.value = '';
    ward.disabled = !t.value;
    document.getElementById('ward-list').innerHTML = wardsOf(t.value).map((w) => `<option value="${esc(w)}">`).join('');
    if (t.value) ward.focus();
  }
});

root.addEventListener('click', (e) => {
  const del = e.target.closest('[data-del-addr]');
  if (del) {
    e.preventDefault();
    customer.removeAddress(Number(del.dataset.delAddr));
    saved.addresses.splice(Number(del.dataset.delAddr), 1);
    addrChoice = saved.addresses.length ? 0 : 'new';
    render();
  }
  if (e.target.closest('[data-forget]')) {
    customer.clear();
    Object.assign(saved, { name: '', phone: '', addresses: [], orders: [] });
    addrChoice = 'new';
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

  const c = collect(form);
  if (!validate(form, c)) return;
  const t = currentTotals();
  if (t.errors.length) { errBox.textContent = t.errors.join('. '); return; }
  const custErr = validateCustomer(c);
  if (custErr) { errBox.textContent = custErr; return; }

  const payload = {
    customer: { name: c.name, phone: c.phone, province: c.province, ward: c.ward, street: c.street, note: c.note },
    items: cart.items(),
    voucher: cart.voucher()?.code || '',
    payment: form.elements.payment.value,
    website: form.elements.website.value, // bẫy bot spam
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
    if (form.elements.remember.checked) {
      customer.saveContact(c.name, c.phone);
      if (addrChoice !== 'new' || form.elements.saveAddr.checked) {
        customer.saveAddress({ province: c.province, ward: c.ward, street: c.street, label: c.label || '' });
      }
    }
    customer.rememberOrder(res.order);
    sessionStorage.setItem('hn_last_order', JSON.stringify(res.order));
    cart.clear();
    location.href = `success.html?id=${encodeURIComponent(res.order.order_id)}`;
  } catch (err) {
    errBox.textContent = 'Lỗi kết nối: ' + err.message + '. Đơn chưa được gửi, vui lòng thử lại.';
  } finally {
    submitting = false;
    btn.disabled = false;
    if (document.getElementById('submit')) btn.textContent = `Đặt hàng · ${formatMoney(currentTotals().total)}`;
  }
});

bindVoucher(root);
window.addEventListener('cart:change', refreshSummary);
render();
