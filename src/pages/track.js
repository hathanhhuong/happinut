import { initLayout } from '../ui/layout.js';
import { esc } from '../ui/components.js';
import { orderItemsHtml, statusHtml, vietQrUrl } from '../ui/order.js';
import { trackOrder } from '../api.js';
import { customer } from '../customer.js';
import { formatMoney } from '../pricing.js';

const { settings } = await initLayout('track');
const root = document.getElementById('track');
const recent = customer.get().orders;
const params = new URLSearchParams(location.search);

root.innerHTML = `
  <h1>Tra cứu đơn hàng</h1>
  <p class="muted">Nhập mã đơn (VD: HN-261225-001) và số điện thoại đã dùng khi đặt.</p>
  <form class="panel track-form" id="tf">
    <label class="field"><span class="label">Mã đơn</span><input name="id" required placeholder="HN-…" value="${esc(params.get('id') || '')}" /></label>
    <label class="field"><span class="label">Số điện thoại</span><input name="phone" type="tel" required value="${esc(customer.get().phone)}" /></label>
    <button class="btn" type="submit">Tra cứu</button>
  </form>
  ${recent.length ? `<div class="recent"><p class="label">Đơn gần đây trên thiết bị này</p>
    ${recent.map((o) => `<button class="chip" data-id="${esc(o.id)}" data-phone="${esc(o.phone)}">${esc(o.id)} · ${formatMoney(o.total)}</button>`).join('')}</div>` : ''}
  <div id="result" aria-live="polite"></div>`;

const form = document.getElementById('tf');
const result = document.getElementById('result');

async function lookup() {
  const id = form.id.value.trim().toUpperCase();
  const phone = form.phone.value.trim();
  if (!id || !phone) return;
  result.innerHTML = '<div class="loading">Đang tra cứu…</div>';
  try {
    const res = await trackOrder(id, phone);
    if (!res.ok) { result.innerHTML = `<div class="alert">${esc(res.message)}</div>`; return; }
    const o = res.order;
    const needPay = o.payment === 'BANK' && !o.paid && !['Huỷ', 'Hủy'].includes(o.status) && settings.bank_id && settings.account_no;
    result.innerHTML = `
      <section class="panel">
        <h2>Đơn ${esc(o.order_id)}</h2>
        <p class="muted">Đặt lúc ${esc(new Date(o.created_at).toLocaleString('vi-VN'))}</p>
        ${statusHtml(o.status, o)}
        <p>Thanh toán: <b>${o.payment === 'BANK' ? 'Chuyển khoản' : 'COD'}</b> · ${o.paid ? '<span class="ok">Đã thanh toán</span>' : '<span class="warn">Chưa thanh toán</span>'}</p>
        ${o.address ? `<p>Giao tới: ${esc(o.address)}</p>` : ''}
        ${orderItemsHtml(o)}
        ${needPay ? `<div class="qr-box"><p>Quét mã để chuyển khoản:</p><img src="${esc(vietQrUrl(settings, o))}" alt="QR chuyển khoản" width="240" height="240" /></div>` : ''}
      </section>`;
  } catch (err) {
    result.innerHTML = `<div class="alert">Lỗi kết nối: ${esc(err.message)}</div>`;
  }
}

form.addEventListener('submit', (e) => { e.preventDefault(); lookup(); });
root.addEventListener('click', (e) => {
  const c = e.target.closest('.recent [data-id]');
  if (!c) return;
  form.id.value = c.dataset.id;
  form.phone.value = c.dataset.phone;
  lookup();
});
if (params.get('id') && form.phone.value) lookup();
