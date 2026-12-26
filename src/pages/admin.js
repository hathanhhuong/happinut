import '../styles.css';
import '../admin.css';
import { apiPost, clearCatalogCache } from '../api.js';
import { DEMO_MODE } from '../config.js';
import { formatGrams, formatMoney, hasValue, isOn, isTrue, NEXT_STATUSES, normalizeStatus, num, stockGrams, unitPrice } from '../pricing.js';
import { esc, toast } from '../ui/components.js';
import { dayText } from '../ui/order.js';
import { GROUPS, groupOf, dashboard, customers, report, dayKey } from '../admin/stats.js';

const TOKEN_KEY = 'hn_admin_token';
const app = document.getElementById('admin');
const TABS = [
  ['home', 'Tổng quan'], ['orders', 'Đơn hàng'], ['products', 'Sản phẩm'],
  ['stock', 'Kho'], ['customers', 'Khách'], ['reports', 'Báo cáo'],
];
const STOCK_LABEL = { NHAP: 'Nhập hàng', XUAT_DON: 'Xuất theo đơn', HOAN_DON: 'Hoàn do huỷ đơn', HONG: 'Hàng hỏng', DIEU_CHINH: 'Điều chỉnh' };

let token = localStorage.getItem(TOKEN_KEY) || '';
let data = null;
let loadedAt = null;
const ui = {
  view: 'home',
  group: 'confirm',
  orderQuery: '',
  form: null, // { id, type: 'confirm' | 'date' | 'cancel' }
  product: null, // sản phẩm đang sửa, hoặc { _new: true }
  productQuery: '',
  stockFilter: '',
  customerQuery: '',
  range: '30',
  by: 'day',
};

// ===================== Kết nối =====================

async function call(action, body = {}) {
  const res = await apiPost({ action: 'admin.' + action, token, ...body });
  if (res.code === 'AUTH') {
    logout();
    throw new Error(res.message);
  }
  if (!res.ok) throw new Error(res.message || 'Có lỗi xảy ra');
  return res;
}

async function load() {
  data = await call('data');
  loadedAt = new Date();
}

function logout() {
  token = '';
  data = null;
  localStorage.removeItem(TOKEN_KEY);
  renderLogin();
}

async function run(btn, fn, okMsg) {
  if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = 'Đang lưu…'; }
  try {
    await fn();
    clearCatalogCache();
    if (okMsg) toast(okMsg);
    render();
  } catch (err) {
    toast(err.message, 'err');
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = btn.dataset.label; }
  }
}

// ===================== Tiện ích =====================

const today = () => dayKey(new Date());
const addDays = (n) => dayKey(new Date(Date.now() + n * 86400000));
const leadDays = () => num(data.settings?.default_lead_days) || 1;
const productById = (id) => data.products.find((p) => String(p.id) === String(id));
const time = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? '' : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const statusClass = (s) => 'st-' + (GROUPS.findIndex((g) => g.statuses.includes(normalizeStatus(s))) + 1);

function replaceOrder(o) {
  const i = data.orders.findIndex((x) => x.order_id === o.order_id);
  if (i >= 0) data.orders[i] = o;
}

function replaceProduct(p) {
  const i = data.products.findIndex((x) => String(x.id) === String(p.id));
  if (i >= 0) data.products[i] = p;
  else data.products.push(p);
}

// ===================== Đăng nhập =====================

function renderLogin(message = '') {
  app.innerHTML = `
    <div class="adm-login">
      <form id="login" class="panel">
        <h1>🥜 Happinut · Quản lý</h1>
        <label class="field"><span class="label">Mật khẩu</span>
          <input type="password" name="password" autocomplete="current-password" required autofocus />
        </label>
        <button class="btn btn-block" type="submit">Đăng nhập</button>
        <p class="form-error" role="alert">${esc(message)}</p>
        ${DEMO_MODE ? '<p class="muted small">Bản demo: mật khẩu là <b>demo</b></p>' : ''}
      </form>
    </div>`;
}

app.addEventListener('submit', async (e) => {
  if (!e.target.matches('#login')) return;
  e.preventDefault();
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Đang đăng nhập…';
  try {
    const res = await apiPost({ action: 'admin.login', password: e.target.password.value });
    if (!res.ok) throw new Error(res.message);
    token = res.token;
    localStorage.setItem(TOKEN_KEY, token);
    await load();
    render();
  } catch (err) {
    renderLogin(err.message);
  }
});

// ===================== Khung trang =====================

function render() {
  if (!data) return renderLogin();
  const d = dashboard(data.orders, data.products, today());
  const views = { home: homeView, orders: ordersView, products: productsView, stock: stockView, customers: customersView, reports: reportsView };
  app.innerHTML = `
    <header class="adm-head">
      <b>🥜 Happinut</b>
      <span class="muted small">Cập nhật ${loadedAt ? time(loadedAt) : ''}</span>
      <span class="adm-head-actions">
        <button class="btn btn-outline btn-sm" data-refresh>↻ Tải lại</button>
        <a class="btn btn-ghost btn-sm" href="index.html" target="_blank" rel="noopener">Xem web</a>
        <button class="link-btn" data-logout>Đăng xuất</button>
      </span>
    </header>
    ${DEMO_MODE ? '<div class="demo-bar">Bản demo: dữ liệu lưu trên trình duyệt này</div>' : ''}
    <nav class="adm-tabs">${TABS.map(([k, label]) => `<a href="#${k}" class="${ui.view === k ? 'active' : ''}">${label}${k === 'orders' && d.pending ? ` <span class="pill">${d.pending}</span>` : ''}</a>`).join('')}</nav>
    <main class="adm-main">${views[ui.view](d)}</main>`;
}

function syncHash() {
  const v = location.hash.slice(1);
  ui.view = TABS.some(([k]) => k === v) ? v : 'home';
}
window.addEventListener('hashchange', () => { syncHash(); ui.form = null; render(); window.scrollTo(0, 0); });

// ===================== Tổng quan =====================

function stat(label, value, href = '', tone = '') {
  const inner = `<span class="stat-label">${label}</span><b class="stat-value">${value}</b>`;
  return href ? `<a class="stat ${tone}" href="${href}">${inner}</a>` : `<div class="stat ${tone}">${inner}</div>`;
}

function homeView(d) {
  const pending = data.orders.filter((o) => groupOf(o) === 'confirm').slice(0, 5);
  return `
    <div class="stats">
      ${stat('Đơn mới cần gọi xác nhận', d.pending, '#orders', d.pending ? 'warn' : '')}
      ${stat('Cần chuẩn bị', d.toPrepare, '#orders')}
      ${stat('Đang giao', d.shipping, '#orders')}
      ${stat('Cần giao hôm nay', d.deliverToday, '#orders', d.deliverToday ? 'warn' : '')}
      ${stat('Doanh thu hôm nay', formatMoney(d.revenueToday), '#reports', 'good')}
      ${stat(`Doanh thu tháng này · ${d.ordersMonth} đơn`, formatMoney(d.revenueMonth), '#reports', 'good')}
    </div>
    <p class="muted small">Doanh thu chỉ tính đơn đã <b>Hoàn tất</b> (tiền hàng sau giảm giá, chưa gồm phí ship).</p>
    <section class="panel">
      <h2>Sắp hết hàng</h2>
      ${d.lowStock.length ? `<ul class="plain">${d.lowStock.map((x) => `<li><b>${esc(x.name)}</b>: còn ${formatGrams(x.stock)} <span class="muted">(ngưỡng ${formatGrams(x.low)})</span></li>`).join('')}</ul>
        <p>Cần nhập thêm khoảng <b>${formatMoney(d.reorderCost)}</b> để đủ mức tồn mong muốn. <a href="#stock">Nhập hàng →</a></p>`
        : '<p class="muted">Không có sản phẩm nào dưới ngưỡng.</p>'}
    </section>
    <section>
      <h2>Đơn cần xác nhận</h2>
      ${pending.length ? pending.map(orderCard).join('') : '<p class="muted">Không có đơn mới. 🎉</p>'}
    </section>`;
}

// ===================== Đơn hàng =====================

function ordersView() {
  const counts = Object.fromEntries(GROUPS.map((g) => [g.key, 0]));
  data.orders.forEach((o) => { counts[groupOf(o)]++; });
  return `
    <div class="toolbar">
      <input type="search" data-q="orderQuery" placeholder="Tìm mã đơn, tên, SĐT…" value="${esc(ui.orderQuery)}" />
    </div>
    <div class="chips">${GROUPS.map((g) => `<button class="chip ${!ui.orderQuery && ui.group === g.key ? 'active' : ''}" data-group="${g.key}">${g.label} (${counts[g.key]})</button>`).join('')}</div>
    <div id="list">${orderList()}</div>`;
}

function orderList() {
  const q = fold(ui.orderQuery.trim());
  let list = q
    ? data.orders.filter((o) => fold(`${o.order_id} ${o.name} ${o.phone} ${o.address}`).includes(q))
    : data.orders.filter((o) => groupOf(o) === ui.group);
  if (!q && ui.group === 'deliver') {
    list = [...list].sort((a, b) => String(a.delivery_date || '9').localeCompare(String(b.delivery_date || '9')));
  }
  return list.length ? list.slice(0, 200).map(orderCard).join('') : '<p class="muted empty">Không có đơn nào.</p>';
}

function orderActions(o) {
  const s = normalizeStatus(o.status);
  const next = NEXT_STATUSES[s] || [];
  const b = [];
  if (s !== 'Hoàn tất' && s !== 'Huỷ') b.push(`<a class="btn btn-outline btn-sm" href="tel:${esc(o.phone)}">📞 Gọi</a>`);
  if (next.includes('Đã xác nhận')) b.push(`<button class="btn btn-sm" data-form="confirm" data-id="${esc(o.order_id)}">Xác nhận</button>`);
  if (next.includes('Đã chuẩn bị')) b.push(`<button class="btn btn-sm" data-status="Đã chuẩn bị" data-id="${esc(o.order_id)}">Đã chuẩn bị</button>`);
  if (next.includes('Đang giao')) b.push(`<button class="btn btn-sm" data-status="Đang giao" data-id="${esc(o.order_id)}">Đang giao</button>`);
  if (next.includes('Hoàn tất')) b.push(`<button class="btn btn-sm btn-good" data-status="Hoàn tất" data-id="${esc(o.order_id)}">Hoàn tất</button>`);
  if (['Đã xác nhận', 'Đã chuẩn bị', 'Đang giao'].includes(s)) b.push(`<button class="btn btn-ghost btn-sm" data-form="date" data-id="${esc(o.order_id)}">Đổi ngày giao</button>`);
  if (s !== 'Huỷ') b.push(`<button class="btn btn-ghost btn-sm" data-paid="${o.paid ? '0' : '1'}" data-id="${esc(o.order_id)}">${o.paid ? 'Bỏ "đã nhận tiền"' : '✓ Đã nhận tiền'}</button>`);
  if (next.includes('Huỷ')) b.push(`<button class="btn btn-ghost btn-sm danger" data-form="cancel" data-id="${esc(o.order_id)}">Huỷ đơn</button>`);
  return b.join('');
}

function orderForm(o) {
  const f = ui.form;
  if (!f || f.id !== o.order_id) return '';
  if (f.type === 'cancel') {
    return `<form class="inline-form" data-do="cancel" data-id="${esc(o.order_id)}">
      <input name="reason" placeholder="Lý do huỷ (bắt buộc), VD: khách đổi ý" required maxlength="200" />
      <button class="btn btn-sm danger-fill" type="submit">Huỷ đơn & hoàn kho</button>
      <button class="link-btn" type="button" data-close-form>Đóng</button>
    </form>`;
  }
  const value = o.delivery_date || addDays(leadDays());
  return `<form class="inline-form" data-do="${f.type}" data-id="${esc(o.order_id)}">
    <label>Ngày giao <input type="date" name="date" value="${esc(value)}" min="${today()}" required /></label>
    <button class="btn btn-sm" type="submit">${f.type === 'confirm' ? 'Xác nhận đơn' : 'Lưu ngày giao'}</button>
    <button class="link-btn" type="button" data-close-form>Đóng</button>
  </form>`;
}

function orderCard(o) {
  const s = normalizeStatus(o.status);
  const summary = (o.items || []).map((i) => `${esc(i.name)} ${esc(i.size)}g×${esc(i.qty)}`).join(', ');
  const late = o.delivery_date && o.delivery_date < today() && ['Đã xác nhận', 'Đã chuẩn bị', 'Đang giao'].includes(s);
  return `<article class="ocard ${statusClass(s)}">
    <div class="ocard-top">
      <b>#${esc(o.order_id)}</b>
      <span class="badge-st">${esc(s)}</span>
    </div>
    <p><b>${esc(o.name)}</b> · <a href="tel:${esc(o.phone)}">${esc(o.phone)}</a> <span class="muted small">· ${time(o.created_at)}</span></p>
    <p>${esc(o.address)}${o.zone ? ` <span class="muted small">· ${esc(o.zone)}</span>` : ''}</p>
    <p class="muted small">${summary}</p>
    <p><b>${formatMoney(o.total)}</b> · ${o.payment === 'BANK' ? 'Chuyển khoản' : 'COD'} · ${o.paid ? '<span class="ok">Đã nhận tiền</span>' : '<span class="muted">Chưa nhận tiền</span>'}</p>
    ${o.delivery_date && s !== 'Huỷ' ? `<p class="${late ? 'warn' : ''}">🚚 Giao: <b>${esc(dayText(o.delivery_date))}</b>${late ? ' (trễ hẹn)' : ''}</p>` : ''}
    ${o.note ? `<p class="note">📝 ${esc(o.note)}</p>` : ''}
    ${o.cancel_reason ? `<p class="warn small">Lý do huỷ: ${esc(o.cancel_reason)}</p>` : ''}
    <div class="ocard-actions">${orderActions(o)}</div>
    ${orderForm(o)}
    <details><summary>Chi tiết & lịch sử</summary>
      <table class="mini">${(o.items || []).map((i) => `<tr><td>${esc(i.name)} ${esc(i.size)}g</td><td>×${esc(i.qty)}</td><td class="num">${formatMoney(i.line)}</td></tr>`).join('')}
        <tr><td colspan="2">Tạm tính</td><td class="num">${formatMoney(o.subtotal)}</td></tr>
        ${num(o.discount) ? `<tr><td colspan="2">Giảm (${esc(o.voucher)})</td><td class="num">−${formatMoney(o.discount)}</td></tr>` : ''}
        <tr><td colspan="2">Phí ship</td><td class="num">${formatMoney(o.shipping)}</td></tr>
        <tr><td colspan="2">Giá vốn ước tính</td><td class="num">${formatMoney(o.cost)}</td></tr>
      </table>
      <pre class="history">${esc(o.history || '')}</pre>
    </details>
  </article>`;
}

async function updateOrder(btn, body, msg) {
  await run(btn, async () => {
    const res = await call('updateOrder', body);
    replaceOrder(res.order);
    ui.form = null;
    if (body.status === 'Huỷ') await load(); // server đã hoàn kho → lấy lại tồn kho mới
  }, msg);
}

// ===================== Sản phẩm =====================

function productsView() {
  return `
    ${ui.product ? productForm(ui.product) : ''}
    <div class="toolbar">
      <input type="search" data-q="productQuery" placeholder="Tìm sản phẩm…" value="${esc(ui.productQuery)}" />
      <button class="btn btn-ghost" data-sync-images title="Lấy ảnh đặt tên theo mã sản phẩm trong thư mục Google Drive">🖼️ Lấy ảnh từ Drive</button>
      <button class="btn" data-new-product>＋ Thêm sản phẩm</button>
    </div>
    ${ui.syncNote ? `<p class="notice small">${ui.syncNote}</p>` : ''}
    <div id="list">${productList()}</div>`;
}

function stockText(p) {
  const st = stockGrams(p);
  if (st === null) return '<span class="muted">Không theo dõi</span>';
  if (st < 250) return `<span class="warn">${formatGrams(st)} · Hết</span>`;
  if (num(p.low_stock_g) > 0 && st < num(p.low_stock_g)) return `<span class="warn">${formatGrams(st)} · Sắp hết</span>`;
  return formatGrams(st);
}

function productList() {
  const q = fold(ui.productQuery.trim());
  const list = data.products.filter((p) => !q || fold(`${p.id} ${p.name} ${p.category}`).includes(q))
    .sort((a, b) => (num(a.sort) || 999) - (num(b.sort) || 999));
  return `<div class="ptable">${list.map((p) => {
    const price = ['250', '500'].map((s) => (unitPrice(p, s) > 0 ? `${s}g: ${formatMoney(unitPrice(p, s))}` : '')).filter(Boolean).join(' · ');
    const on = isOn(p.active);
    return `<div class="prow ${on ? '' : 'off'}">
      <div><b>${esc(p.name)}</b>${isTrue(p.featured) ? ' <span class="pill">Nổi bật</span>' : ''}<br /><span class="muted small">${esc(p.category)} · ${esc(p.id)}</span></div>
      <div class="small">${price || '<span class="warn">Chưa có giá</span>'}</div>
      <div class="small">${stockText(p)}</div>
      <div class="prow-actions">
        <button class="btn btn-sm ${on ? 'btn-ghost' : ''}" data-toggle-active="${esc(p.id)}">${on ? 'Đang bán · Tắt' : 'Đang ẩn · Bật'}</button>
        <button class="btn btn-outline btn-sm" data-edit-product="${esc(p.id)}">Sửa</button>
      </div>
    </div>`;
  }).join('')}</div>`;
}

function productForm(p) {
  const isNew = Boolean(p._new);
  const v = (k) => esc(p[k] ?? '');
  const cats = [...new Set(data.products.map((x) => x.category).filter(Boolean))];
  const field = (k, label, attrs = '') => `<label class="field"><span class="label">${label}</span><input name="${k}" value="${v(k)}" ${attrs} /></label>`;
  return `<form class="panel pform" id="pform">
    <h2>${isNew ? 'Thêm sản phẩm' : 'Sửa: ' + esc(p.name)}</h2>
    <div class="row2">
      ${field('id', 'Mã sản phẩm (không dấu) *', isNew ? 'required pattern="[a-z0-9][a-z0-9-]{1,39}" placeholder="vd: hat-dieu-rang"' : 'readonly')}
      ${field('name', 'Tên sản phẩm *', 'required maxlength="80"')}
    </div>
    <div class="row2">
      <label class="field"><span class="label">Danh mục</span><input name="category" value="${v('category')}" list="cats" /><datalist id="cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
      ${field('sort', 'Thứ tự hiển thị', 'type="number" min="0"')}
    </div>
    <div class="row4">
      ${field('price_250', 'Giá 250g', 'type="number" min="0" step="1" placeholder="0 = không bán"')}
      ${field('sale_250', 'Giá sale 250g', 'type="number" min="0" step="1"')}
      ${field('price_500', 'Giá 500g', 'type="number" min="0" step="1" placeholder="0 = không bán"')}
      ${field('sale_500', 'Giá sale 500g', 'type="number" min="0" step="1"')}
    </div>
    <div class="pform-photo">
      <img class="pform-img" src="${v('image_url')}" alt="" ${p.image_url ? '' : 'hidden'} />
      <div class="pform-photo-body">
        ${isNew
          ? '<p class="muted small">Tạo sản phẩm xong, mở lại để tải ảnh lên.</p>'
          : `<label class="btn btn-ghost btn-sm upload-btn">📷 Tải ảnh lên<input type="file" accept="image/jpeg,image/png,image/webp" data-upload hidden /></label>
             <span class="muted small" data-upload-status>Chụp hoặc chọn ảnh, tự thu nhỏ trước khi gửi.</span>`}
        <label class="field"><span class="label">Hoặc dán link ảnh (https://…)</span><input name="image_url" value="${v('image_url')}" type="url" placeholder="Để trống = dùng ảnh mẫu theo danh mục" /></label>
      </div>
    </div>
    ${field('short_desc', 'Mô tả ngắn (hiện ở thẻ sản phẩm)', 'maxlength="160"')}
    <label class="field"><span class="label">Mô tả chi tiết</span><textarea name="description" rows="3">${v('description')}</textarea></label>
    <div class="row2">
      ${field('ingredients', 'Thành phần')}
      ${field('nutrition', 'Dinh dưỡng')}
    </div>
    <div class="row2">
      ${field('shelf_life', 'Hạn sử dụng')}
      ${field('combo_items', 'Thành phần combo (nếu là combo)', 'placeholder="vd: dieu-rang-muoi:200, mac-ca:150"')}
    </div>
    <fieldset class="row4">
      <label class="check"><input type="checkbox" name="active" ${isNew || isOn(p.active) ? 'checked' : ''} /> Đang bán</label>
      <label class="check"><input type="checkbox" name="featured" ${isTrue(p.featured) ? 'checked' : ''} /> Nổi bật ở trang chủ</label>
      <label class="check"><input type="checkbox" name="track_stock" ${isNew || hasValue(p.stock_g) ? 'checked' : ''} /> Theo dõi tồn kho</label>
    </fieldset>
    <div class="row4">
      ${field('cost_per_kg', 'Giá vốn / kg', 'type="number" min="0" step="1"')}
      ${field('low_stock_g', 'Cảnh báo khi dưới (g)', 'type="number" min="0" step="1"')}
      ${field('reorder_g', 'Mức tồn mong muốn (g)', 'type="number" min="0" step="1"')}
      <div class="field"><span class="label">Tồn hiện tại</span><p>${isNew ? 'Nhập hàng ở tab Kho sau khi tạo' : stockText(p)}</p></div>
    </div>
    <div class="actions-row left">
      <button class="btn" type="submit">${isNew ? 'Tạo sản phẩm' : 'Lưu thay đổi'}</button>
      <button class="btn btn-ghost" type="button" data-close-product>Huỷ</button>
    </div>
  </form>`;
}

function readProductForm(form) {
  const f = form.elements;
  const out = {};
  ['id', 'name', 'category', 'sort', 'price_250', 'sale_250', 'price_500', 'sale_500', 'image_url', 'short_desc', 'description',
    'ingredients', 'nutrition', 'shelf_life', 'combo_items', 'cost_per_kg', 'low_stock_g', 'reorder_g'].forEach((k) => { out[k] = f[k].value.trim(); });
  ['active', 'featured', 'track_stock'].forEach((k) => { out[k] = f[k].checked; });
  // Không gửi lại ảnh nếu không đổi (ảnh đã tải lên được lưu sẵn ở server)
  if (out.image_url === String(ui.product?.image_url ?? '')) delete out.image_url;
  return out;
}

// ===================== Kho =====================

function stockView() {
  const tracked = data.products.filter((p) => stockGrams(p) !== null);
  const moves = data.stock.filter((m) => !ui.stockFilter || String(m.product_id) === ui.stockFilter).slice(0, 100);
  const options = (sel) => data.products.map((p) => `<option value="${esc(p.id)}" ${String(p.id) === sel ? 'selected' : ''}>${esc(p.name)}${stockGrams(p) !== null ? ' · ' + formatGrams(stockGrams(p)) : ''}</option>`).join('');
  return `
    <form class="panel" id="sform">
      <h2>Phiếu kho</h2>
      <div class="chips" role="radiogroup">
        <label class="chip-radio"><input type="radio" name="type" value="NHAP" checked /> Nhập hàng</label>
        <label class="chip-radio"><input type="radio" name="type" value="HONG" /> Hàng hỏng</label>
        <label class="chip-radio"><input type="radio" name="type" value="DIEU_CHINH" /> Điều chỉnh (±)</label>
      </div>
      <div class="row4">
        <label class="field"><span class="label">Sản phẩm *</span><select name="product_id" required><option value="">— Chọn —</option>${options(ui.stockFilter)}</select></label>
        <label class="field"><span class="label">Số gram *</span><input name="grams" type="number" step="1" required placeholder="VD: 5000 = 5kg" /></label>
        <label class="field" data-cost><span class="label">Tổng tiền nhập (₫)</span><input name="cost" type="number" min="0" step="1" placeholder="Để tính giá vốn" /></label>
        <label class="field"><span class="label">Ghi chú</span><input name="note" maxlength="200" placeholder="Nhà cung cấp, lý do…" /></label>
      </div>
      <button class="btn" type="submit">Lưu phiếu</button>
    </form>

    <section class="panel">
      <h2>Tồn kho</h2>
      <table class="mini wide">
        <thead><tr><th>Sản phẩm</th><th class="num">Tồn</th><th class="num">Cảnh báo</th><th class="num">Giá vốn/kg</th></tr></thead>
        <tbody>${tracked.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${stockText(p)}</td><td class="num">${num(p.low_stock_g) ? formatGrams(p.low_stock_g) : '—'}</td><td class="num">${num(p.cost_per_kg) ? formatMoney(p.cost_per_kg) : '—'}</td></tr>`).join('')}</tbody>
      </table>
      ${data.products.length > tracked.length ? `<p class="muted small">${data.products.length - tracked.length} sản phẩm không theo dõi kho (combo hoặc đã tắt theo dõi).</p>` : ''}
    </section>

    <section class="panel">
      <div class="section-head"><h2>Lịch sử nhập / xuất</h2>
        <select data-stock-filter><option value="">Tất cả sản phẩm</option>${data.products.map((p) => `<option value="${esc(p.id)}" ${String(p.id) === ui.stockFilter ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      </div>
      ${moves.length ? `<table class="mini wide">
        <thead><tr><th>Lúc</th><th>Sản phẩm</th><th>Loại</th><th class="num">Gram</th><th class="num">Còn</th></tr></thead>
        <tbody>${moves.map((m) => `<tr><td>${time(m.time)}</td><td>${esc(m.product_name || m.product_id)}</td><td>${esc(STOCK_LABEL[m.type] || m.type)}${m.order_id ? ` <span class="muted small">${esc(m.order_id)}</span>` : ''}${m.note ? `<br /><span class="muted small">${esc(m.note)}</span>` : ''}</td><td class="num ${num(m.grams) < 0 ? 'warn' : 'ok'}">${num(m.grams) > 0 ? '+' : ''}${formatGrams(m.grams)}</td><td class="num">${hasValue(m.stock_after) ? formatGrams(m.stock_after) : ''}</td></tr>`).join('')}</tbody>
      </table>` : '<p class="muted">Chưa có giao dịch kho.</p>'}
    </section>`;
}

// ===================== Khách hàng =====================

function customersView() {
  return `
    <div class="toolbar"><input type="search" data-q="customerQuery" placeholder="Tìm tên, SĐT, địa chỉ…" value="${esc(ui.customerQuery)}" /></div>
    <div id="list">${customerList()}</div>`;
}

function customerList() {
  const q = fold(ui.customerQuery.trim());
  const list = customers(data.orders).filter((c) => !q || fold(`${c.name} ${c.phone} ${c.address}`).includes(q));
  if (!list.length) return '<p class="muted empty">Chưa có khách hàng.</p>';
  return `<p class="muted small">${list.length} khách · khách quen = từ 2 đơn trở lên</p>` + list.slice(0, 300).map((c) => `
    <div class="ccard">
      <div><b>${esc(c.name)}</b> ${c.orders >= 2 ? '<span class="pill">Khách quen</span>' : ''}<br />
        <a href="tel:${esc(c.phone)}">${esc(c.phone)}</a> <span class="muted small">· ${esc(c.address)}</span></div>
      <div class="small">${c.orders} đơn · đã mua <b>${formatMoney(c.spent)}</b><br /><span class="muted">Gần nhất ${time(c.last)}</span></div>
      <button class="btn btn-outline btn-sm" data-customer-orders="${esc(c.phone)}">Xem đơn</button>
    </div>`).join('');
}

// ===================== Báo cáo =====================

function rangeOf(key) {
  const now = new Date();
  const ym = (d) => dayKey(d).slice(0, 7);
  if (key === '7') return { from: addDays(-6), to: today() };
  if (key === '30') return { from: addDays(-29), to: today() };
  if (key === 'month') return { from: ym(now) + '-01', to: today() };
  if (key === 'lastmonth') {
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    return { from: dayKey(first), to: dayKey(last) };
  }
  return { from: '', to: '' };
}

function reportsView() {
  const r = report(data.orders, { ...rangeOf(ui.range), by: ui.by });
  const t = r.total;
  const sel = (name, opts, cur) => `<select data-report="${name}">${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  return `
    <div class="toolbar">
      ${sel('range', [['7', '7 ngày qua'], ['30', '30 ngày qua'], ['month', 'Tháng này'], ['lastmonth', 'Tháng trước'], ['all', 'Từ trước tới nay']], ui.range)}
      ${sel('by', [['day', 'Theo ngày'], ['month', 'Theo tháng']], ui.by)}
    </div>
    <div class="stats">
      ${stat('Doanh thu (tiền hàng sau giảm)', formatMoney(t.revenue), '', 'good')}
      ${stat('Số đơn hoàn tất', t.orders)}
      ${stat('Giá trị đơn trung bình', formatMoney(t.aov))}
      ${stat('Lãi gộp ước tính', formatMoney(t.margin), '', t.margin >= 0 ? 'good' : 'warn')}
      ${stat('Giá vốn', formatMoney(t.cost))}
      ${stat('Đã giảm giá cho khách', formatMoney(t.discount))}
    </div>
    ${r.pending.orders ? `<p class="notice small">📦 Còn <b>${r.pending.orders} đơn đang xử lý</b> (${formatMoney(r.pending.revenue)} tiền hàng) — chỉ được tính vào doanh thu khi bạn chuyển đơn sang <b>Hoàn tất</b> ở tab Đơn hàng.</p>` : ''}
    ${r.noCost ? `<p class="notice small">⚠️ ${r.noCost} đơn hoàn tất chưa có giá vốn nên lãi gộp đang bằng doanh thu. Nhập <b>Giá vốn / kg</b> ở tab Sản phẩm (hoặc tổng tiền khi Nhập hàng ở tab Kho) để các đơn sau tính đúng.</p>` : ''}
    <p class="muted small">Lãi gộp = tiền hàng sau giảm giá − giá vốn (theo giá vốn lúc đặt). Phí ship thu được: ${formatMoney(t.shipping)} — trừ đi chi phí giao thực tế của bạn.</p>
    <section class="panel">
      <h2>Chi tiết ${ui.by === 'day' ? 'theo ngày' : 'theo tháng'}</h2>
      ${r.rows.length ? `<table class="mini wide"><thead><tr><th>${ui.by === 'day' ? 'Ngày' : 'Tháng'}</th><th class="num">Đơn</th><th class="num">Doanh thu</th><th class="num">TB/đơn</th><th class="num">Lãi gộp</th></tr></thead>
        <tbody>${r.rows.map((x) => `<tr><td>${esc(x.key.split('-').reverse().join('/'))}</td><td class="num">${x.orders}</td><td class="num">${formatMoney(x.revenue)}</td><td class="num">${formatMoney(x.aov)}</td><td class="num">${formatMoney(x.margin)}</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">Chưa có đơn hoàn tất trong khoảng này.</p>'}
    </section>
    <section class="panel">
      <h2>Sản phẩm bán chạy</h2>
      ${r.top.length ? `<table class="mini wide"><thead><tr><th>Sản phẩm</th><th class="num">Số gói</th><th class="num">Khối lượng</th><th class="num">Doanh thu</th></tr></thead>
        <tbody>${r.top.slice(0, 15).map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${p.qty}</td><td class="num">${formatGrams(p.grams)}</td><td class="num">${formatMoney(p.revenue)}</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">Chưa có dữ liệu.</p>'}
    </section>`;
}

// ===================== Sự kiện =====================

app.addEventListener('click', async (e) => {
  const t = e.target;
  const btn = t.closest('button');
  if (t.closest('[data-logout]')) {
    call('logout').catch(() => {});
    logout();
    return;
  }
  if (t.closest('[data-refresh]')) return run(btn, load, 'Đã tải dữ liệu mới');
  const g = t.closest('[data-group]');
  if (g) { ui.group = g.dataset.group; ui.orderQuery = ''; ui.form = null; return render(); }
  const f = t.closest('[data-form]');
  if (f) { ui.form = { id: f.dataset.id, type: f.dataset.form }; render(); app.querySelector('.inline-form input')?.focus(); return; }
  if (t.closest('[data-close-form]')) { ui.form = null; return render(); }
  const st = t.closest('[data-status]');
  if (st) return updateOrder(btn, { order_id: st.dataset.id, status: st.dataset.status }, `Đơn ${st.dataset.id}: ${st.dataset.status}`);
  const paid = t.closest('[data-paid]');
  if (paid) return updateOrder(btn, { order_id: paid.dataset.id, paid: paid.dataset.paid === '1' }, 'Đã cập nhật thanh toán');

  if (t.closest('[data-sync-images]')) {
    return run(btn, async () => {
      const r = await call('syncImages');
      const name = (id) => esc(productById(id)?.name || id);
      ui.syncNote = (r.updated.length ? `Đã cập nhật ảnh: ${r.updated.map(name).join(', ')}.` : `Không có ảnh mới (${r.matched} sản phẩm đã có ảnh từ Drive).`)
        + (r.unmatched.length ? ` Không khớp mã sản phẩm nào: ${r.unmatched.map(esc).join(', ')} — đổi tên file theo mã (VD: mac-ca.jpg).` : '');
      if (r.updated.length) { await load(); clearCatalogCache(); }
      render();
    }, 'Đã kiểm tra thư mục ảnh');
  }
  if (t.closest('[data-new-product]')) { ui.product = { _new: true }; render(); window.scrollTo(0, 0); return; }
  const ep = t.closest('[data-edit-product]');
  if (ep) { ui.product = { ...productById(ep.dataset.editProduct) }; render(); window.scrollTo(0, 0); return; }
  if (t.closest('[data-close-product]')) { ui.product = null; return render(); }
  const ta = t.closest('[data-toggle-active]');
  if (ta) {
    const p = productById(ta.dataset.toggleActive);
    return run(btn, async () => {
      const res = await call('saveProduct', { product: { id: p.id, name: p.name, active: !isOn(p.active) } });
      replaceProduct(res.product);
    }, isOn(p.active) ? `Đã ẩn ${p.name}` : `Đã mở bán ${p.name}`);
  }
  const co = t.closest('[data-customer-orders]');
  if (co) { ui.orderQuery = co.dataset.customerOrders; location.hash = '#orders'; }
});

app.addEventListener('submit', async (e) => {
  const form = e.target;
  const btn = form.querySelector('button[type="submit"]');
  if (form.matches('.inline-form')) {
    e.preventDefault();
    const id = form.dataset.id;
    if (form.dataset.do === 'cancel') return updateOrder(btn, { order_id: id, status: 'Huỷ', cancel_reason: form.reason.value.trim() }, `Đã huỷ đơn ${id}`);
    if (form.dataset.do === 'confirm') return updateOrder(btn, { order_id: id, status: 'Đã xác nhận', delivery_date: form.date.value }, `Đã xác nhận đơn ${id}`);
    return updateOrder(btn, { order_id: id, delivery_date: form.date.value }, 'Đã đổi ngày giao');
  }
  if (form.matches('#pform')) {
    e.preventDefault();
    const product = readProductForm(form);
    const isNew = Boolean(ui.product?._new);
    return run(btn, async () => {
      const res = await call('saveProduct', { product, isNew });
      replaceProduct(res.product);
      ui.product = null;
    }, isNew ? 'Đã tạo sản phẩm' : 'Đã lưu sản phẩm');
  }
  if (form.matches('#sform')) {
    e.preventDefault();
    const f = form.elements;
    const body = { product_id: f.product_id.value, type: f.type.value, grams: f.grams.value, cost: f.type.value === 'NHAP' ? f.cost.value : '', note: f.note.value };
    return run(btn, async () => {
      const res = await call('stockMove', body);
      replaceProduct(res.product);
      data.stock.unshift(res.move);
      ui.stockFilter = body.product_id;
    }, `Đã lưu phiếu: ${res2text(body)}`);
  }
});

function res2text(b) {
  return `${STOCK_LABEL[b.type]} ${formatGrams(Math.abs(num(b.grams)))} ${productById(b.product_id)?.name || ''}`;
}

app.addEventListener('input', (e) => {
  const key = e.target.dataset.q;
  if (!key) return;
  ui[key] = e.target.value;
  const list = document.getElementById('list');
  if (key === 'orderQuery') {
    list.innerHTML = orderList();
    app.querySelectorAll('[data-group]').forEach((c) => c.classList.toggle('active', !ui.orderQuery && c.dataset.group === ui.group));
  }
  if (key === 'productQuery') list.innerHTML = productList();
  if (key === 'customerQuery') list.innerHTML = customerList();
});

/** Thu nhỏ ảnh về tối đa 1200px, xuất JPEG (~150–400KB). */
async function shrinkImage(file, max = 1200) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Chỉ nhận ảnh JPEG, PNG hoặc WebP');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // nền trắng cho ảnh PNG trong suốt
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function uploadPhoto(input) {
  const file = input.files?.[0];
  const p = ui.product;
  if (!file || !p || p._new) return;
  const form = input.closest('form');
  const status = form.querySelector('[data-upload-status]');
  const label = input.closest('label');
  label.classList.add('loading');
  status.textContent = 'Đang tải ảnh lên…';
  try {
    const dataUrl = await shrinkImage(file);
    const res = await call('uploadImage', { product_id: p.id, dataUrl });
    p.image_url = res.image_url;
    replaceProduct({ ...productById(p.id), image_url: res.image_url });
    clearCatalogCache();
    form.elements.image_url.value = res.image_url;
    const img = form.querySelector('.pform-img');
    img.src = res.image_url;
    img.hidden = false;
    status.textContent = 'Đã lưu ảnh mới ✓';
    toast('Đã cập nhật ảnh ' + p.name);
  } catch (err) {
    status.textContent = err.message;
    toast(err.message, 'error');
  } finally {
    label.classList.remove('loading');
    input.value = '';
  }
}

app.addEventListener('change', (e) => {
  const t = e.target;
  if (t.matches('[data-upload]')) return uploadPhoto(t);
  if (t.dataset.report) { ui[t.dataset.report] = t.value; render(); }
  if (t.matches('[data-stock-filter]')) { ui.stockFilter = t.value; render(); }
  if (t.name === 'type' && t.closest('#sform')) {
    t.form.querySelector('[data-cost]').hidden = t.value !== 'NHAP';
    t.form.grams.placeholder = t.value === 'DIEU_CHINH' ? 'Âm để trừ, VD: -200' : 'VD: 5000 = 5kg';
  }
});

// ===================== Khởi động =====================

syncHash();
if (!token) {
  renderLogin();
} else {
  load().then(render).catch((err) => { if (token) renderLogin(err.message); });
}
