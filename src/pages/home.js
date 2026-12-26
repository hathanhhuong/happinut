import { initLayout } from '../ui/layout.js';
import { lanterns, plumBranch } from '../ui/tet.js';
import { esc, productCard, stockPhoto } from '../ui/components.js';
import { activeZones, formatMoney, isTrue, num, parseCombo, voucherLabel } from '../pricing.js';

const hero = document.getElementById('hero');
hero.insertAdjacentHTML('afterbegin', `<div class="hero-deco" aria-hidden="true">${plumBranch}${lanterns}</div>`);
const heroPhoto = stockPhoto('hero-tet');
if (heroPhoto) {
  hero.style.setProperty('--hero-photo', `url("${heroPhoto}")`);
  hero.classList.add('has-photo');
}
const { products, promos = [], zones = [] } = await initLayout('home');
const bySort = (a, b) => (Number(a.sort) || 999) - (Number(b.sort) || 999);
const isCombo = (p) => p.category === 'Combo' || parseCombo(p).length > 0;
const singles = products.filter((p) => !isCombo(p)).sort(bySort);
const combos = products.filter(isCombo).sort(bySort);

function show(id, html) {
  document.getElementById(id).innerHTML = html;
  document.getElementById(id + '-wrap').hidden = !html;
}

let featured = singles.filter((p) => isTrue(p.featured));
if (!featured.length) featured = singles.slice(0, 4);
show('featured', featured.map(productCard).join(''));
show('combos', combos.map(productCard).join(''));
show('all', singles.filter((p) => !featured.includes(p)).map(productCard).join(''));

show('offers', promos.map((v) => {
  const min = num(v.min_order);
  return `<div class="offer-card">
    <b>${esc(voucherLabel(v)).replace(/^./, (c) => c.toUpperCase())}</b>
    <span>${min ? `Đơn từ ${formatMoney(min)}` : 'Mọi đơn hàng'}</span>
    <small>${v.auto ? 'Tự động áp dụng khi đặt' : `Nhập mã <b>${esc(v.code)}</b>`}</small>
  </div>`;
}).join(''));

const list = activeZones(zones);
const typeOf = (z) => String(z.type || '').toUpperCase();
const buildings = list.filter((z) => typeOf(z) === 'BUILDING');
const shipText = (z) => (num(z.ship_fee) === 0 ? 'miễn phí ship'
  : `ship ${formatMoney(z.ship_fee)}${num(z.freeship_min) ? `, miễn phí từ ${formatMoney(z.freeship_min)}` : ''}`);
const rows = [];
if (buildings.length) {
  rows.push(`<li><span>🏢</span><div><b>${buildings.map((z) => esc(z.name)).join(' · ')}</b><br />Giao tận căn hộ, ${esc(shipText(buildings[0]))}</div></li>`);
}
list.filter((z) => typeOf(z) !== 'BUILDING').forEach((z) => {
  const icon = { WARD: '📍', PROVINCE: '🏙️', DEFAULT: '🚚' }[typeOf(z)] || '🚚';
  rows.push(`<li><span>${icon}</span><div><b>${esc(z.name)}</b><br />${esc(shipText(z)).replace(/^./, (c) => c.toUpperCase())}</div></li>`);
});
show('delivery', rows.join(''));
