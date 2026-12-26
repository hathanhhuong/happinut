// Nén ảnh cho web: npm run images
//   photos/<mã-sản-phẩm>.jpg  → public/images/products/<mã>.webp  (ảnh thật của bạn)
//   photos/stock/<loại>.jpg   → public/images/stock/<loại>.webp    (ảnh mạng theo danh mục, banner)
// Rồi ghi danh sách ảnh có sẵn vào src/data/images.json để web chỉ dùng ảnh thật sự tồn tại.
import { readdirSync, mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, parse, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { DEMO_PRODUCTS } from '../src/demo-data.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const IMG = /\.(jpe?g|png|webp|heic|heif|avif|tiff?)$/i;
const MAX = 1200;
const knownIds = new Set(DEMO_PRODUCTS.map((p) => p.id));

/** "Hạt Điều Rang Muối (1).JPG" → "hat-dieu-rang-muoi-1" */
function slug(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

async function convert(srcDir, outDir, { hero = false } = {}) {
  if (!existsSync(srcDir)) return [];
  mkdirSync(outDir, { recursive: true });
  const done = [];
  for (const f of readdirSync(srcDir)) {
    const src = join(srcDir, f);
    if (!statSync(src).isFile() || !IMG.test(f)) continue;
    const id = slug(parse(f).name);
    const width = hero && id.startsWith('hero') ? 1920 : MAX;
    const out = join(outDir, id + '.webp');
    let quality = 78;
    let info;
    // Giảm chất lượng dần đến khi dưới ~200KB (banner ~320KB)
    const limit = width > MAX ? 320_000 : 200_000;
    do {
      info = await sharp(src).rotate().resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
        .webp({ quality, effort: 5 }).toFile(out);
      quality -= 8;
    } while (info.size > limit && quality >= 40);
    console.log(`  ${f} → ${relative(root, out)} (${info.width}×${info.height}, ${Math.round(info.size / 1024)}KB)`);
    done.push(id);
  }
  return done.sort();
}

console.log('Ảnh sản phẩm (photos/):');
const products = await convert(join(root, 'photos'), join(root, 'public/images/products'));
const unknown = products.filter((id) => !knownIds.has(id));
if (unknown.length) console.log(`  ℹ Không có trong dữ liệu demo: ${unknown.join(', ')} (bình thường nếu Sheet thật có các mã này; nếu không, đổi tên file theo mã sản phẩm)`);
console.log('Ảnh mẫu theo danh mục (photos/stock/):');
const stock = await convert(join(root, 'photos/stock'), join(root, 'public/images/stock'), { hero: true });

// Gộp với ảnh đã có sẵn trong public/ (máy khác không có photos/ vẫn giữ được danh sách)
const list = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.webp')).map((f) => f.slice(0, -5)) : []);
const manifest = {
  products: list(join(root, 'public/images/products')).sort(),
  stock: list(join(root, 'public/images/stock')).sort(),
};
writeFileSync(join(root, 'src/data/images.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Xong: ${manifest.products.length} ảnh sản phẩm, ${manifest.stock.length} ảnh mẫu → src/data/images.json`);
