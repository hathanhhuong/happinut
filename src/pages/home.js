import { initLayout } from '../ui/layout.js';
import { productCard } from '../ui/components.js';

const { products } = await initLayout('home');
const featured = [...products].sort((a, b) => (Number(a.sort) || 999) - (Number(b.sort) || 999)).slice(0, 8);
document.getElementById('featured').innerHTML = featured.map(productCard).join('');
