import { formatMoney, unitPrice, availablePacks, indexProducts, voucherLabel, voucherType, SIZES } from '../pricing.js';

let byId = {};
/** Ghi nhớ toàn bộ danh mục để tính tồn kho combo (combo trừ kho của sản phẩm thành phần). */
export function useProducts(products) {
  byId = indexProducts(products);
}

/** Số gói còn bán được (null = không giới hạn). */
export function packsLeft(p, size) {
  return availablePacks(p, size, byId);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const CATEGORY_ICON = {
  'Hạt điều': '🥜',
  'Mắc ca': '🌰',
  'Óc chó': '🌰',
  'Hạnh nhân': '🌰',
  'Hạt dẻ cười': '🥜',
  'Hạt mix': '🥗',
  Granola: '🥣',
  'Hạt nhỏ': '🌻',
  'Xoài sấy': '🥭',
  'Khoai sấy': '🍠',
  Bánh: '🍪',
  Combo: '🎁',
};

function hue(str) {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return 20 + (h % 40); // tông vàng-cam-nâu ấm
}

/** Ảnh sản phẩm; nếu chưa có image_url thì vẽ ảnh tạm theo danh mục. */
export function productImage(p, cls = '') {
  if (p.image_url) {
    return `<img class="pimg ${cls}" src="${esc(p.image_url)}" alt="${esc(p.name)}" loading="lazy" />`;
  }
  const h = hue(p.category || p.name);
  return `<div class="pimg pimg-ph ${cls}" style="--h:${h}" role="img" aria-label="${esc(p.name)}">
    <span class="pimg-icon">${CATEGORY_ICON[p.category] || '🥜'}</span>
    <span class="pimg-name">${esc(p.name)}</span>
  </div>`;
}

export function priceHtml(p, size) {
  const base = Number(p['price_' + size]) || 0;
  const unit = unitPrice(p, size);
  return unit < base
    ? `<span class="price">${formatMoney(unit)}</span> <s class="price-old">${formatMoney(base)}</s>`
    : `<span class="price">${formatMoney(unit)}</span>`;
}

export function isOnSale(p) {
  return SIZES.some((s) => unitPrice(p, s) < (Number(p['price_' + s]) || 0));
}

/** Các size có bán (ô giá trên Sheet có số). Món chỉ bán 500g thì chỉ có ['500']. */
export function sizesOf(p) {
  return SIZES.filter((s) => unitPrice(p, s) > 0);
}

export function isSoldOut(p, size) {
  const left = packsLeft(p, size);
  return (left !== null && left <= 0) || unitPrice(p, size) <= 0;
}

export function productCard(p) {
  const url = `product.html?id=${encodeURIComponent(p.id)}`;
  const sizes = sizesOf(p);
  const allOut = sizes.every((s) => isSoldOut(p, s));
  const badges = [
    isOnSale(p) ? '<span class="badge badge-sale">Giảm giá</span>' : '',
    allOut ? '<span class="badge badge-out">Hết hàng</span>' : '',
  ].join('');
  const buttons = sizes.map((s) => {
    const out = isSoldOut(p, s);
    return `<button class="size-add" data-add="${esc(p.id)}" data-size="${s}" ${out ? 'disabled' : ''} title="Thêm gói ${s}g vào giỏ">
      <span class="size-add-label">${s}g</span>
      <span class="size-add-price">${out ? 'Hết hàng' : formatMoney(unitPrice(p, s))}</span>
    </button>`;
  }).join('');
  return `<article class="card">
    <a href="${url}" class="card-media">${productImage(p)}<div class="badges">${badges}</div></a>
    <div class="card-body">
      <p class="card-cat">${esc(p.category)}</p>
      <h3 class="card-title"><a href="${url}">${esc(p.name)}</a></h3>
      <p class="card-desc">${esc(p.short_desc)}</p>
      <div class="size-adds ${sizes.length === 1 ? 'single' : ''}">${buttons}</div>
    </div>
  </article>`;
}

let toastTimer;
export function toast(msg, type = 'ok') {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.dataset.type = type;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

export function promoText(v) {
  const min = Number(v.min_order) || 0;
  const cond = min > 0 ? ` cho đơn từ ${formatMoney(min)}` : '';
  const what = voucherLabel(v);
  if (v.auto) return `Tự động <b>${esc(what)}</b>${cond}`;
  return `Nhập <b>${esc(v.code)}</b> ${esc(what)}${cond}`;
}

export function isFreeshipVoucher(v) {
  return voucherType(v) === 'FREESHIP';
}
