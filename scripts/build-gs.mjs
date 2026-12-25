// Sinh apps-script/Shared.gs từ src/pricing.js + src/demo-data.js
// để Apps Script dùng ĐÚNG logic tính giá của website.
import { readFileSync, writeFileSync } from 'node:fs';

const strip = (file) =>
  readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export (const|function|let)/gm, '$1');

const out = `// =====================================================================
// FILE TỰ SINH bằng \`npm run build:gs\` — ĐỪNG SỬA TRỰC TIẾP.
// Nguồn: src/pricing.js và src/demo-data.js
// =====================================================================

${strip('pricing.js')}
${strip('demo-data.js')}`;

writeFileSync(new URL('../apps-script/Shared.gs', import.meta.url), out);
const code = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
writeFileSync(new URL('../apps-script/AllInOne.gs', import.meta.url), code + '\n\n' + out);
console.log('Đã tạo apps-script/Shared.gs và apps-script/AllInOne.gs (bản gộp để dán 1 lần)');
