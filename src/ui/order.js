import { formatMoney } from '../pricing.js';
import { esc } from './components.js';

export const STATUSES = ['Mới', 'Đã xác nhận', 'Đang giao', 'Hoàn tất'];

export function vietQrUrl(settings, order) {
  const q = new URLSearchParams({ amount: String(order.total), addInfo: order.order_id, accountName: settings.account_name || '' });
  return `https://img.vietqr.io/image/${encodeURIComponent(settings.bank_id)}-${encodeURIComponent(settings.account_no)}-compact2.png?${q}`;
}

export function orderItemsHtml(order) {
  const rows = (order.items || []).map((i) => `
    <tr><td>${esc(i.name)} <span class="muted">· ${esc(i.size)}g</span></td><td class="num">×${esc(i.qty)}</td><td class="num">${formatMoney(i.line)}</td></tr>`).join('');
  return `<table class="order-table">
    <tbody>${rows}</tbody>
    <tfoot>
      <tr><td colspan="2">Tạm tính</td><td class="num">${formatMoney(order.subtotal)}</td></tr>
      <tr><td colspan="2">Phí vận chuyển</td><td class="num">${Number(order.shipping) ? formatMoney(order.shipping) : 'Miễn phí'}</td></tr>
      ${Number(order.discount) ? `<tr class="discount"><td colspan="2">Mã ${esc(order.voucher)}</td><td class="num">−${formatMoney(order.discount)}</td></tr>` : ''}
      <tr class="grand"><td colspan="2">Tổng cộng</td><td class="num">${formatMoney(order.total)}</td></tr>
    </tfoot>
  </table>`;
}

export function statusHtml(status) {
  if (status === 'Huỷ') return '<p class="status-cancel">Đơn hàng đã bị huỷ</p>';
  const idx = Math.max(0, STATUSES.indexOf(status));
  return `<ol class="steps">${STATUSES.map((s, i) => `<li class="${i <= idx ? 'done' : ''} ${i === idx ? 'current' : ''}">${esc(s)}</li>`).join('')}</ol>`;
}
