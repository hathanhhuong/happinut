import { initLayout } from '../ui/layout.js';
import { esc } from '../ui/components.js';
import { orderItemsHtml, vietQrUrl } from '../ui/order.js';
import { formatMoney } from '../pricing.js';

const { settings } = await initLayout('');
const root = document.getElementById('success');
const id = new URLSearchParams(location.search).get('id');
let order = null;
try { order = JSON.parse(sessionStorage.getItem('hn_last_order') || 'null'); } catch { /* bỏ qua */ }

if (!order || order.order_id !== id) {
  root.innerHTML = `<div class="empty"><h1>Cảm ơn bạn!</h1><p>Xem tình trạng đơn ${esc(id || '')} tại trang <a href="track.html">Tra cứu đơn hàng</a>.</p></div>`;
} else {
  const zalo = String(settings.zalo || '').replace(/\D/g, '');
  const bank = order.payment === 'BANK' && settings.bank_id && settings.account_no;
  root.innerHTML = `
    <div class="success-head">
      <div class="big-check" aria-hidden="true">✓</div>
      <h1>Đặt hàng thành công!</h1>
      <p>Mã đơn của bạn: <b class="order-id">${esc(order.order_id)}</b></p>
      <p class="muted">Shop sẽ gọi số <b>${esc(order.phone)}</b> để xác nhận đơn và hẹn ngày giao. Lưu mã đơn để tra cứu khi cần.</p>
      ${order.savings > 0 ? `<p class="savings">🎉 Bạn đã tiết kiệm <b>${formatMoney(order.savings)}</b></p>` : ''}
    </div>
    ${bank ? `
    <section class="panel qr-box">
      <h2>Chuyển khoản để hoàn tất</h2>
      <img src="${esc(vietQrUrl(settings, order))}" alt="Mã QR chuyển khoản ${esc(formatMoney(order.total))}" width="280" height="280" />
      <dl class="bank-info">
        <div><dt>Ngân hàng</dt><dd>${esc(settings.bank_id)}</dd></div>
        <div><dt>Số tài khoản</dt><dd><b>${esc(settings.account_no)}</b> <button class="link-btn" data-copy="${esc(settings.account_no)}">Sao chép</button></dd></div>
        <div><dt>Chủ tài khoản</dt><dd>${esc(settings.account_name)}</dd></div>
        <div><dt>Số tiền</dt><dd><b>${formatMoney(order.total)}</b></dd></div>
        <div><dt>Nội dung</dt><dd><b>${esc(order.order_id)}</b> <button class="link-btn" data-copy="${esc(order.order_id)}">Sao chép</button></dd></div>
      </dl>
      <p class="muted small">Mở app ngân hàng → Quét QR. Số tiền và nội dung đã điền sẵn.</p>
    </section>` : `<section class="panel"><p>💵 Thanh toán <b>${formatMoney(order.total)}</b> bằng tiền mặt khi nhận hàng.</p></section>`}
    <section class="panel">
      <h2>Chi tiết đơn</h2>
      <p><b>${esc(order.name)}</b> · ${esc(order.phone)}<br />${esc(order.address)}${order.door_delivery ? '<br /><span class="ok">Giao tận căn hộ</span>' : ''}</p>
      ${order.note ? `<p class="muted">Ghi chú: ${esc(order.note)}</p>` : ''}
      ${orderItemsHtml(order)}
    </section>
    <div class="actions-row">
      <a class="btn btn-outline" href="track.html?id=${encodeURIComponent(order.order_id)}">Tra cứu đơn</a>
      ${zalo ? `<a class="btn btn-outline" href="https://zalo.me/${zalo}" target="_blank" rel="noopener">Nhắn Zalo cho shop</a>` : ''}
      <a class="btn" href="shop.html">Tiếp tục mua sắm</a>
    </div>`;

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    await navigator.clipboard.writeText(b.dataset.copy);
    b.textContent = 'Đã chép ✓';
  });
}
