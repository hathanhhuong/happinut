import { formatMoney, unitPrice, availablePacks, indexProducts, voucherLabel, voucherType, SIZES, foldText, MAX_QTY } from '../pricing.js';
import { cart } from '../cart.js';
import IMAGES from '../data/images.json';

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

// Ảnh mẫu theo loại hạt (public/images/stock/<loại>.webp), dò theo tên rồi theo danh mục.
// Thứ tự quan trọng: "mix" và "combo" đứng trước để "Mix 5 loại hạt điều…" không bị nhận là hạt điều.
const STOCK_MATCH = [
  [/combo|hop qua|qua tet/, 'combo'],
  [/\bmix\b|thap cam/, 'hat-mix'],
  [/granola|yen mach/, 'granola'],
  [/\bbanh\b/, 'banh'],
  [/mac ca/, 'mac-ca'],
  [/oc cho/, 'oc-cho'],
  [/hanh nhan/, 'hanh-nhan'],
  [/de cuoi/, 'de-cuoi'],
  [/huong duong/, 'huong-duong'],
  [/\bchia\b/, 'chia'],
  [/\bbi\b/, 'hat-bi'],
  [/xoai/, 'xoai-say'],
  [/khoai/, 'khoai-say'],
  [/dieu/, 'hat-dieu'],
];
const base = import.meta.env?.BASE_URL || '/';
// images.json: { products: { id: mã phiên bản }, stock: { loại: mã phiên bản } }
const asMap = (x) => (Array.isArray(x) ? Object.fromEntries(x.map((k) => [k, ''])) : x || {});
const productVer = asMap(IMAGES.products);
const stockVer = asMap(IMAGES.stock);
const hasProductPhoto = { has: (id) => id in productVer };
const hasStock = { has: (k) => k in stockVer };
const withVer = (url, v) => (v ? `${url}?v=${v}` : url);

function stockKey(text) {
  const t = foldText(text);
  const hit = STOCK_MATCH.find(([re, key]) => re.test(t) && hasStock.has(key));
  return hit ? hit[1] : null;
}

/** Ảnh hiển thị cho sản phẩm: link ảnh trong Sheet → ảnh thật trong repo → ảnh mẫu theo loại → null. */
export function photoUrl(p) {
  if (p.image_url) return String(p.image_url);
  if (hasProductPhoto.has(String(p.id))) return withVer(`${base}images/products/${p.id}.webp`, productVer[String(p.id)]);
  const key = stockKey(p.name) || stockKey(p.category);
  return key ? withVer(`${base}images/stock/${key}.webp`, stockVer[key]) : null;
}

export function stockPhoto(key) {
  return hasStock.has(key) ? withVer(`${base}images/stock/${key}.webp`, stockVer[key]) : null;
}

/** Ảnh sản phẩm; chưa có ảnh nào thì vẽ ảnh tạm theo danh mục. */
export function productImage(p, cls = '') {
  const url = photoUrl(p);
  const ph = placeholder(p, cls);
  if (!url) return ph;
  // Link hỏng (VD ảnh Drive bị xoá) → thay bằng ảnh tạm
  return `<img class="pimg ${cls}" src="${esc(url)}" alt="${esc(p.name)}" loading="lazy" decoding="async" width="600" height="450"
    onerror="this.outerHTML=this.nextElementSibling.innerHTML"/><template>${ph}</template>`;
}

function placeholder(p, cls) {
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

/** Ô chọn 1 size trên thẻ sản phẩm: chưa có trong giỏ → nút "+ 250g"; đã có → bộ chọn số lượng − n +. */
export function sizeSlot(p, s) {
  const id = String(p.id);
  const out = isSoldOut(p, s);
  const price = out ? 'Hết hàng' : formatMoney(unitPrice(p, s));
  const qty = out ? 0 : cart.items().find((i) => i.id === id && i.size === s)?.qty || 0;
  const attrs = `class="size-slot" data-slot="${esc(id)}" data-size="${s}"`;
  if (!qty) {
    return `<div ${attrs}><button class="size-add" data-add="${esc(id)}" data-size="${s}" ${out ? 'disabled' : ''} title="Thêm gói ${s}g vào giỏ">
      <span class="size-add-label">${s}g</span>
      <span class="size-add-price">${price}</span>
    </button></div>`;
  }
  const left = packsLeft(p, s);
  const max = Math.min(MAX_QTY, left ?? MAX_QTY);
  return `<div ${attrs}><div class="size-step">
    <span class="size-step-label">${s}g · ${price}</span>
    <div class="size-step-ctrl">
      <button type="button" data-step="-1" aria-label="Bớt 1 gói ${s}g">−</button>
      <b aria-live="polite">${qty}</b>
      <button type="button" data-step="1" aria-label="Thêm 1 gói ${s}g" ${qty >= max ? 'disabled' : ''}>+</button>
    </div>
  </div></div>`;
}

export function productCard(p) {
  const url = `product.html?id=${encodeURIComponent(p.id)}`;
  const sizes = sizesOf(p);
  const allOut = sizes.every((s) => isSoldOut(p, s));
  const badges = [
    isOnSale(p) ? '<span class="badge badge-sale">Giảm giá</span>' : '',
    allOut ? '<span class="badge badge-out">Hết hàng</span>' : '',
  ].join('');
  const buttons = sizes.map((s) => sizeSlot(p, s)).join('');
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
