import '../styles.css';
import { getCatalog, checkVoucher } from '../api.js';
import { cart } from '../cart.js';
import { customer } from '../customer.js';
import { DEMO_MODE } from '../config.js';
import { computeTotals, formatMoney, MAX_QTY } from '../pricing.js';
import { esc, productImage, toast, promoText, useProducts, sizeSlot } from './components.js';
import { miniLantern } from './tet.js';

const NAV = [
  ['home', 'index.html', 'Trang chủ'],
  ['shop', 'shop.html', 'Cửa hàng'],
  ['track', 'track.html', 'Tra cứu đơn'],
  ['about', 'about.html', 'Về Happinut'],
  ['policy', 'policy.html', 'Chính sách'],
];

let catalog = null;

function headerHtml(active) {
  const links = NAV.map(([key, href, label]) => `<a href="${href}" class="${key === active ? 'active' : ''}">${label}</a>`).join('');
  return `
    <div class="promo-bar" id="promo-bar" hidden></div>
    ${DEMO_MODE ? '<div class="demo-bar">Chế độ DEMO: dữ liệu mẫu, đơn hàng chỉ lưu trên trình duyệt này.</div>' : ''}
    <header class="site-header">
      <div class="container header-inner">
        <button class="icon-btn nav-toggle" aria-label="Mở menu" aria-expanded="false">☰</button>
        <a href="index.html" class="logo"><span class="logo-mark">🥜</span><span>Happinut</span>${miniLantern}</a>
        <nav class="main-nav" id="main-nav">${links}</nav>
        <button class="icon-btn cart-btn" aria-label="Mở giỏ hàng">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
          <span class="cart-count" hidden>0</span>
        </button>
      </div>
    </header>`;
}

function footerHtml(s) {
  const zalo = s.zalo ? `<a href="https://zalo.me/${esc(String(s.zalo).replace(/\D/g, ''))}" target="_blank" rel="noopener">Zalo: ${esc(s.zalo)}</a>` : '';
  return `
    <footer class="site-footer">
      <div class="container footer-grid">
        <div>
          <a href="index.html" class="logo"><span class="logo-mark">🥜</span><span>${esc(s.shop_name || 'Happinut')}</span></a>
          <p>${esc(s.slogan || '')}</p>
        </div>
        <div>
          <h4>Liên hệ</h4>
          <p>Hotline: <a href="tel:${esc(String(s.hotline || '').replace(/\s/g, ''))}">${esc(s.hotline || '')}</a></p>
          <p>${zalo}</p>
        </div>
        <div>
          <h4>Hỗ trợ</h4>
          <p><a href="track.html">Tra cứu đơn hàng</a></p>
          <p><a href="policy.html">Giao hàng & đổi trả</a></p>
        </div>
      </div>
      <p class="container copyright">© ${new Date().getFullYear()} ${esc(s.shop_name || 'Happinut')}</p>
    </footer>`;
}

function drawerShell() {
  return `
    <div class="drawer-backdrop" hidden></div>
    <aside class="drawer" aria-label="Giỏ hàng" aria-hidden="true">
      <div class="drawer-head">
        <h2>Giỏ hàng</h2>
        <button class="icon-btn drawer-close" aria-label="Đóng giỏ hàng">✕</button>
      </div>
      <div class="drawer-body"></div>
    </aside>`;
}

export function openDrawer() {
  document.querySelector('.drawer').classList.add('open');
  document.querySelector('.drawer').setAttribute('aria-hidden', 'false');
  document.querySelector('.drawer-backdrop').hidden = false;
  document.body.classList.add('no-scroll');
}

function closeDrawer() {
  document.querySelector('.drawer').classList.remove('open');
  document.querySelector('.drawer').setAttribute('aria-hidden', 'true');
  document.querySelector('.drawer-backdrop').hidden = true;
  document.body.classList.remove('no-scroll');
}

/** Bảng tạm tính / ưu đãi / ship / tổng — dùng ở giỏ hàng và trang thanh toán. */
export function totalsHtml(t) {
  let ship;
  if (!t.shippingKnown) ship = '<span class="muted">Tính khi chọn địa chỉ</span>';
  else if (t.shipping > 0) ship = formatMoney(t.shipping);
  else if (t.shipFee > 0) ship = `<s class="muted">${formatMoney(t.shipFee)}</s> Miễn phí`;
  else ship = 'Miễn phí';
  const dv = t.discountVoucher;
  const dLabel = dv ? (dv.auto ? `Ưu đãi ${esc(dv.label)}` : `Mã ${esc(dv.code)} · ${esc(dv.label)}`) : '';
  return `
    <dl class="totals">
      <div><dt>Tạm tính</dt><dd>${formatMoney(t.subtotal)}</dd></div>
      ${t.discount > 0 ? `<div class="discount"><dt>${dLabel}</dt><dd>−${formatMoney(t.discount)}</dd></div>` : ''}
      <div><dt>Phí giao hàng${t.zone ? `<small class="muted"> · ${esc(t.zone.name)}</small>` : ''}</dt><dd>${ship}</dd></div>
      <div class="grand"><dt>Tổng thanh toán</dt><dd>${formatMoney(t.total)}</dd></div>
    </dl>
    ${t.savings > 0 ? `<p class="savings">🎉 Bạn tiết kiệm được <b>${formatMoney(t.savings)}</b></p>` : ''}`;
}

/** Gợi ý mua thêm để được ưu đãi / freeship. */
export function offerHtml(t) {
  if (!t.subtotal) return '';
  const tips = [];
  if (t.nextOffer) tips.push(`Thêm <b>${formatMoney(t.nextOffer.remaining)}</b> để được <b>${esc(t.nextOffer.label)}</b>`);
  if (t.freeshipRemaining) tips.push(`Thêm <b>${formatMoney(t.freeshipRemaining)}</b> để được <b>miễn phí ship</b>`);
  return tips.length ? `<div class="offer">${tips.map((x) => `<p>💡 ${x}</p>`).join('')}</div>` : '';
}

/** Ô nhập mã (thu gọn) — ưu đãi phổ biến đã tự áp dụng, ô này cho mã riêng. */
export function voucherHtml(t) {
  const v = cart.voucher();
  if (v) {
    const info = t.codeInfo;
    const note = !info ? '' : !info.ok ? `<span class="warn">${esc(info.message)}</span>` : info.message ? `<span class="muted">${esc(info.message)}</span>` : '<span class="ok">Đã áp dụng</span>';
    return `<div class="voucher-applied">
      <span>🏷️ <b>${esc(v.code)}</b> — ${note}</span>
      <button class="link-btn" data-voucher-remove>Bỏ mã</button>
    </div>`;
  }
  return `<details class="code-box">
    <summary>Có mã giảm giá?</summary>
    <form class="voucher-form" data-voucher-form>
      <input name="code" placeholder="Nhập mã" autocomplete="off" aria-label="Mã giảm giá" />
      <button class="btn btn-outline" type="submit">Áp dụng</button>
    </form>
    <p class="voucher-msg" aria-live="polite"></p>
  </details>`;
}

let addressProvider = () => customer.get().addresses[0] || null;
/** Trang thanh toán đăng ký hàm trả về địa chỉ đang chọn để tính phí ship. */
export function setAddressProvider(fn) {
  addressProvider = fn;
}

/** Gắn xử lý cho ô voucher trong một vùng (root). */
export function bindVoucher(root) {
  root.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-voucher-form]');
    if (!form) return;
    e.preventDefault();
    const code = form.code.value.trim().toUpperCase();
    const msg = form.parentElement.querySelector('.voucher-msg');
    if (!code) return;
    const btn = form.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Đang kiểm tra…';
    try {
      const res = await checkVoucher(code, cart.items(), addressProvider());
      if (res.ok) {
        cart.setVoucher(res.voucher);
        toast(res.applied ? `Đã áp dụng mã ${code}` : res.message || `Đã lưu mã ${code}`);
      } else {
        msg.textContent = res.message;
        msg.className = 'voucher-msg warn';
      }
    } catch (err) {
      msg.textContent = err.message;
      msg.className = 'voucher-msg warn';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Áp dụng';
    }
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-voucher-remove]')) cart.setVoucher(null);
  });
}

export function currentTotals(address = addressProvider()) {
  const code = cart.voucher();
  return computeTotals(cart.items(), catalog.products, {
    address,
    zones: catalog.zones,
    vouchers: catalog.vouchers,
    code: code?.code || '',
    codeVoucher: code,
    settings: catalog.settings,
  });
}

function renderDrawer() {
  const body = document.querySelector('.drawer-body');
  if (!body || !catalog) return;
  const items = cart.items();
  const byId = Object.fromEntries(catalog.products.map((p) => [String(p.id), p]));

  // Bỏ khỏi giỏ các sản phẩm đã ngừng bán
  const valid = items.filter((i) => byId[i.id]);
  if (valid.length !== items.length) {
    for (const i of items) if (!byId[i.id]) cart.remove(i.id, i.size);
    return;
  }

  if (!items.length) {
    body.innerHTML = `<div class="empty"><p>Giỏ hàng đang trống</p><a class="btn" href="shop.html">Xem sản phẩm</a></div>`;
    return;
  }

  const t = currentTotals();
  const lines = items.map((i) => {
    const p = byId[i.id];
    const calc = t.items.find((x) => x.id === i.id && x.size === i.size);
    return `<li class="line">
      <a href="product.html?id=${encodeURIComponent(p.id)}" class="line-img">${productImage(p, 'sm')}</a>
      <div class="line-info">
        <a href="product.html?id=${encodeURIComponent(p.id)}" class="line-name">${esc(p.name)}</a>
        <span class="line-size">Gói ${i.size}g</span>
        <div class="qty" data-id="${esc(i.id)}" data-size="${i.size}">
          <button data-qty="-1" aria-label="Giảm">−</button><span>${i.qty}</span><button data-qty="1" aria-label="Tăng" ${i.qty >= MAX_QTY ? 'disabled' : ''}>+</button>
        </div>
        ${calc ? '' : '<span class="warn small">Không đủ hàng, vui lòng giảm số lượng</span>'}
      </div>
      <div class="line-right">
        <span class="line-price">${calc ? formatMoney(calc.line) : ''}</span>
        <button class="link-btn" data-remove data-id="${esc(i.id)}" data-size="${i.size}">Xoá</button>
      </div>
    </li>`;
  }).join('');

  body.innerHTML = `
    ${offerHtml(t)}
    <ul class="lines">${lines}</ul>
    <div class="drawer-foot">
      ${voucherHtml(t)}
      ${totalsHtml(t)}
      <a class="btn btn-block ${t.errors.length ? 'disabled' : ''}" href="checkout.html">Đặt hàng</a>
    </div>`;
}

function updateCount() {
  const n = cart.count();
  const el = document.querySelector('.cart-count');
  if (!el) return;
  el.textContent = n;
  el.hidden = n === 0;
}

function bindGlobal() {
  document.querySelector('.cart-btn').addEventListener('click', openDrawer);
  document.querySelector('.drawer-close').addEventListener('click', closeDrawer);
  document.querySelector('.drawer-backdrop').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeDrawer());

  const toggle = document.querySelector('.nav-toggle');
  toggle.addEventListener('click', () => {
    const open = document.getElementById('main-nav').classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  });

  // Nút "thêm vào giỏ" nhanh ở thẻ sản phẩm (mọi trang)
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add]');
    if (!btn) return;
    const p = catalog?.products.find((x) => String(x.id) === btn.dataset.add);
    cart.add(btn.dataset.add, btn.dataset.size, 1);
    toast(`Đã thêm ${p ? p.name : ''} ${btn.dataset.size}g vào giỏ`);
    const cb = document.querySelector('.cart-btn');
    cb.classList.remove('bump');
    void cb.offsetWidth;
    cb.classList.add('bump');
  });

  // Bộ chọn số lượng ngay trên thẻ sản phẩm
  document.addEventListener('click', (e) => {
    const step = e.target.closest('[data-step]');
    if (!step) return;
    const slot = step.closest('.size-slot');
    const { slot: id, size } = slot.dataset;
    const cur = cart.items().find((i) => i.id === id && i.size === size)?.qty || 0;
    cart.setQty(id, size, cur + Number(step.dataset.step));
  });

  const drawer = document.querySelector('.drawer');
  drawer.addEventListener('click', (e) => {
    const q = e.target.closest('[data-qty]');
    if (q) {
      const box = q.closest('.qty');
      const cur = cart.items().find((i) => i.id === box.dataset.id && i.size === box.dataset.size);
      if (cur) cart.setQty(cur.id, cur.size, cur.qty + Number(q.dataset.qty));
    }
    const r = e.target.closest('[data-remove]');
    if (r) cart.remove(r.dataset.id, r.dataset.size);
  });
  bindVoucher(drawer);

  window.addEventListener('cart:change', () => {
    updateCount();
    renderDrawer();
    refreshSlots();
  });
}

function refreshSlots() {
  document.querySelectorAll('.size-slot').forEach((el) => {
    const p = catalog?.products.find((x) => String(x.id) === el.dataset.slot);
    if (!p) return;
    const focused = el.contains(document.activeElement) ? document.activeElement.dataset.step : null;
    el.outerHTML = sizeSlot(p, el.dataset.size);
    // Giữ focus bàn phím sau khi vẽ lại
    if (focused) document.querySelector(`.size-slot[data-slot="${CSS.escape(p.id)}"][data-size="${el.dataset.size}"] [data-step="${focused}"]`)?.focus();
  });
}

/**
 * Dựng khung trang (header, footer, giỏ hàng) và tải danh mục sản phẩm.
 * Trả về catalog: { settings, products, promos }.
 */
export async function initLayout(active) {
  document.body.insertAdjacentHTML('afterbegin', headerHtml(active));
  document.body.insertAdjacentHTML('beforeend', drawerShell());
  bindGlobal();
  updateCount();

  try {
    catalog = await getCatalog();
    catalog.zones ||= [];
    catalog.vouchers ||= [];
    useProducts(catalog.products);
  } catch (err) {
    const main = document.querySelector('main');
    if (main) main.innerHTML = `<div class="container error-box"><h2>Không tải được dữ liệu</h2><p>${esc(err.message)}</p><button class="btn" onclick="location.reload()">Thử lại</button></div>`;
    throw err;
  }

  const s = catalog.settings;
  document.body.insertAdjacentHTML('beforeend', footerHtml(s));
  if (s.zalo) {
    document.body.insertAdjacentHTML('beforeend',
      `<a class="zalo-float" href="https://zalo.me/${esc(String(s.zalo).replace(/\D/g, ''))}" target="_blank" rel="noopener" aria-label="Chat Zalo với shop">Zalo</a>`);
  }
  if (catalog.promos?.length) {
    const bar = document.getElementById('promo-bar');
    bar.innerHTML = catalog.promos.map(promoText).join('<span class="dot">•</span>');
    bar.hidden = false;
  }
  renderDrawer();
  return catalog;
}
