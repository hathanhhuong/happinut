import { formatMoney, ORDER_STATUSES, normalizeStatus } from '../pricing.js';
import { esc } from './components.js';

export const STATUSES = ORDER_STATUSES.filter((s) => s !== 'Huỷ');

/** "2026-12-27" → "Thứ Hai, 27/12" */
export function dayText(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d)) return iso;
  const days = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  return `${days[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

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
      ${Number(order.discount) ? `<tr class="discount"><td colspan="2">Ưu đãi ${esc(String(order.voucher || '').split('+')[0])}</td><td class="num">−${formatMoney(order.discount)}</td></tr>` : ''}
      <tr><td colspan="2">Phí giao hàng${order.zone ? ` <span class="muted">· ${esc(order.zone)}</span>` : ''}</td><td class="num">${Number(order.shipping) ? formatMoney(order.shipping) : 'Miễn phí'}</td></tr>
      <tr class="grand"><td colspan="2">Tổng cộng</td><td class="num">${formatMoney(order.total)}</td></tr>
    </tfoot>
  </table>`;
}

export function statusHtml(raw, order = {}) {
  const status = normalizeStatus(raw);
  if (status === 'Huỷ') return `<p class="status-cancel">Đơn hàng đã bị huỷ${order.cancel_reason ? ': ' + esc(order.cancel_reason) : ''}</p>`;
  const idx = Math.max(0, STATUSES.indexOf(status));
  const eta = order.delivery_date && status !== 'Hoàn tất' ? `<p class="eta">🚚 Ngày giao dự kiến: <b>${esc(dayText(order.delivery_date))}</b></p>` : '';
  return `<ol class="steps">${STATUSES.map((s, i) => `<li class="${i <= idx ? 'done' : ''} ${i === idx ? 'current' : ''}">${esc(s)}</li>`).join('')}</ol>${eta}`;
}
