import { initLayout } from '../ui/layout.js';
import { productCard, esc } from '../ui/components.js';
import { unitPrice } from '../pricing.js';

const { products } = await initLayout('shop');

const params = new URLSearchParams(location.search);
const state = { cat: params.get('cat') || '', q: params.get('q') || '', sort: 'featured' };

const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const categories = [...new Set(products.map((p) => p.category).filter(Boolean))];

const qInput = document.getElementById('q');
const sortSel = document.getElementById('sort');
qInput.value = state.q;

function renderCats() {
  document.getElementById('cats').innerHTML = ['', ...categories]
    .map((c) => `<button class="chip ${c === state.cat ? 'active' : ''}" data-cat="${esc(c)}" role="tab" aria-selected="${c === state.cat}">${esc(c || 'Tất cả')}</button>`)
    .join('');
}

function render() {
  const q = fold(state.q);
  let list = products.filter((p) => (!state.cat || p.category === state.cat) && (!q || fold(`${p.name} ${p.category} ${p.short_desc}`).includes(q)));
  const price = (p) => unitPrice(p, '250') || unitPrice(p, '500');
  if (state.sort === 'price-asc') list.sort((a, b) => price(a) - price(b));
  else if (state.sort === 'price-desc') list.sort((a, b) => price(b) - price(a));
  else if (state.sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  else list.sort((a, b) => (Number(a.sort) || 999) - (Number(b.sort) || 999));

  document.getElementById('count').textContent = `${list.length} sản phẩm`;
  document.getElementById('list').innerHTML = list.length
    ? list.map(productCard).join('')
    : '<p class="empty">Không tìm thấy sản phẩm phù hợp.</p>';
  renderCats();
  const url = new URL(location.href);
  state.cat ? url.searchParams.set('cat', state.cat) : url.searchParams.delete('cat');
  state.q ? url.searchParams.set('q', state.q) : url.searchParams.delete('q');
  history.replaceState(null, '', url);
}

document.getElementById('cats').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  state.cat = b.dataset.cat;
  render();
});
qInput.addEventListener('input', () => { state.q = qInput.value; render(); });
sortSel.addEventListener('change', () => { state.sort = sortSel.value; render(); });

render();
