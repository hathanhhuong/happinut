// Hoạ tiết Tết vẽ bằng SVG (tự vẽ, không dùng ảnh ngoài).

const FLOWER = `<g id="mai">
  <g fill="#ffd23f" stroke="#f0a500" stroke-width=".6">
    <circle cx="0" cy="-6" r="5"/><circle cx="5.7" cy="-1.9" r="5"/><circle cx="3.5" cy="4.9" r="5"/>
    <circle cx="-3.5" cy="4.9" r="5"/><circle cx="-5.7" cy="-1.9" r="5"/>
  </g>
  <circle r="2.6" fill="#e07b00"/>
</g>`;

/** Cành mai vàng (góc banner). */
export const plumBranch = `<svg class="tet-branch" viewBox="0 0 240 170" aria-hidden="true">
  <defs>${FLOWER}</defs>
  <g fill="none" stroke="#5b2e17" stroke-linecap="round">
    <path d="M240 8 C180 20 150 50 112 62 C80 72 52 98 22 150" stroke-width="5"/>
    <path d="M160 36 C150 18 136 10 120 6" stroke-width="3"/>
    <path d="M112 62 C100 44 84 40 66 42" stroke-width="3"/>
    <path d="M70 90 C80 110 78 130 70 150" stroke-width="3"/>
  </g>
  <use href="#mai" x="120" y="8"/><use href="#mai" x="150" y="30" transform="scale(1)"/>
  <use href="#mai" x="66" y="42"/><use href="#mai" x="96" y="58"/><use href="#mai" x="190" y="22"/>
  <use href="#mai" x="40" y="122"/><use href="#mai" x="72" y="146"/><use href="#mai" x="76" y="104"/>
  <g fill="#f7c948"><circle cx="135" cy="24" r="3"/><circle cx="84" cy="70" r="3"/><circle cx="56" cy="110" r="3"/><circle cx="210" cy="14" r="3"/></g>
</svg>`;

function lantern(x, len, scale = 1) {
  return `<g transform="translate(${x} 0) scale(${scale})">
    <line x1="30" y1="0" x2="30" y2="${len}" stroke="#e8b33a" stroke-width="2"/>
    <g transform="translate(0 ${len})">
      <rect x="18" y="0" width="24" height="7" rx="2" fill="#e8b33a"/>
      <ellipse cx="30" cy="33" rx="27" ry="28" fill="#d7191f"/>
      <path d="M30 5 C12 16 12 50 30 61 M30 5 C48 16 48 50 30 61 M30 5 V61" stroke="#9e0e14" stroke-width="2" fill="none"/>
      <circle cx="30" cy="33" r="8" fill="none" stroke="#ffd77a" stroke-width="2"/>
      <rect x="18" y="59" width="24" height="7" rx="2" fill="#e8b33a"/>
      <path d="M23 66 v20 M30 66 v24 M37 66 v20" stroke="#e8b33a" stroke-width="2"/>
    </g>
  </g>`;
}

/** Cặp đèn lồng treo (góc phải banner). */
export const lanterns = `<svg class="tet-lanterns" viewBox="0 0 150 170" aria-hidden="true">
  ${lantern(0, 30, 0.9)}${lantern(70, 60, 1.05)}
</svg>`;

/** Đèn lồng nhỏ cạnh logo. */
export const miniLantern = `<svg class="mini-lantern" viewBox="0 0 60 100" aria-hidden="true">${lantern(0, 4)}</svg>`;
