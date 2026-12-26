import { initLayout, openDrawer } from '../ui/layout.js';
import { productCard, productImage, priceHtml, isSoldOut, sizesOf, packsLeft, esc, toast } from '../ui/components.js';
import { MAX_QTY, parseCombo } from '../pricing.js';
import { cart } from '../cart.js';

const { products } = await initLayout('shop');
const id = new URLSearchParams(location.search).get('id');
const p = products.find((x) => String(x.id) === id);
const detail = document.getElementById('detail');

if (!p) {
  detail.innerHTML = '<div class="empty"><p>Sản phẩm không tồn tại hoặc đã ngừng bán.</p><a class="btn" href="shop.html">Xem sản phẩm khác</a></div>';
} else {
  document.title = `${p.name} — Happinut`;
  document.getElementById('crumb').innerHTML = `› <a href="shop.html?cat=${encodeURIComponent(p.category)}">${esc(p.category)}</a> › ${esc(p.name)}`;

  const sizes = sizesOf(p);
  let size = sizes.find((s) => !isSoldOut(p, s)) || sizes[0] || '250';
  let qty = 1;

  const comboParts = parseCombo(p).map((c) => {
    const item = products.find((x) => String(x.id) === c.id);
    return `${c.grams}g ${item ? item.name : c.id}`;
  });
  const info = [
    ['Mô tả', p.description],
    ['Trong combo có', comboParts.join('\n')],
    ['Thành phần', p.ingredients],
    ['Dinh dưỡng', p.nutrition],
    ['Hạn sử dụng', p.shelf_life],
    ['Bảo quản', 'Nơi khô ráo, thoáng mát, tránh ánh nắng. Sau khi mở, kéo kín miệng túi zip và dùng trong 30 ngày.'],
  ].filter(([, v]) => v);

  function render() {
    const out = isSoldOut(p, size);
    const stock = packsLeft(p, size);
    const maxQty = stock === null ? MAX_QTY : Math.max(0, Math.min(MAX_QTY, stock));
    if (qty > maxQty) qty = Math.max(1, maxQty);
    detail.innerHTML = `
      <div class="pd">
        <div class="pd-media">${productImage(p, 'lg')}</div>
        <div class="pd-info">
          <p class="card-cat">${esc(p.category)}</p>
          <h1>${esc(p.name)}</h1>
          <p class="lead">${esc(p.short_desc)}</p>
          <div class="pd-price">${priceHtml(p, size)}</div>
          <div class="field">
            <span class="label">${sizes.length > 1 ? 'Chọn size' : 'Quy cách'}</span>
            <div class="size-picker" role="radiogroup" aria-label="Size">
              ${sizes.map((s) => `<button role="radio" aria-checked="${s === size}" class="size-opt ${s === size ? 'active' : ''}" data-size="${s}" ${isSoldOut(p, s) ? 'disabled' : ''}>
                Gói ${s}g${isSoldOut(p, s) ? ' · Hết hàng' : ''}</button>`).join('')}
            </div>
          </div>
          <div class="field">
            <span class="label">Số lượng</span>
            <div class="qty qty-lg">
              <button data-step="-1" aria-label="Giảm" ${qty <= 1 ? 'disabled' : ''}>−</button>
              <span>${qty}</span>
              <button data-step="1" aria-label="Tăng" ${qty >= maxQty ? 'disabled' : ''}>+</button>
            </div>
            ${stock !== null && stock > 0 && stock <= 10 ? `<span class="muted small">Chỉ còn ${stock} gói</span>` : ''}
          </div>
          <div class="pd-actions">
            <button class="btn btn-lg" id="add" ${out ? 'disabled' : ''}>${out ? 'Hết hàng' : 'Thêm vào giỏ'}</button>
            <button class="btn btn-outline btn-lg" id="buy" ${out ? 'disabled' : ''}>Mua ngay</button>
          </div>
        </div>
      </div>
      <div class="pd-tabs">
        ${info.map(([k, v]) => `<details ${k === 'Mô tả' ? 'open' : ''}><summary>${esc(k)}</summary><p>${esc(v)}</p></details>`).join('')}
      </div>`;
  }

  detail.addEventListener('click', (e) => {
    const s = e.target.closest('[data-size]');
    if (s && !s.disabled) { size = s.dataset.size; render(); }
    const st = e.target.closest('[data-step]');
    if (st) { qty = Math.max(1, qty + Number(st.dataset.step)); render(); }
    if (e.target.closest('#add')) {
      cart.add(p.id, size, qty);
      toast(`Đã thêm ${qty} gói ${p.name} ${size}g vào giỏ`);
      openDrawer();
    }
    if (e.target.closest('#buy')) {
      cart.add(p.id, size, qty);
      location.href = 'checkout.html';
    }
  });
  render();

  const related = products.filter((x) => x.id !== p.id && x.category === p.category)
    .concat(products.filter((x) => x.id !== p.id && x.category !== p.category))
    .slice(0, 4);
  document.getElementById('related').innerHTML = related.map(productCard).join('');
  document.getElementById('related-wrap').hidden = false;
}
