// Chế độ DEMO: chạy CHÍNH file apps-script/Code.gs ngay trong trình duyệt,
// trên một "Google Sheet giả" lưu ở localStorage. Nhờ vậy bản demo xử lý đơn, voucher, kho, admin…
// giống hệt server thật mà không cần viết lại logic. Chỉ được tải khi chưa cấu hình API_URL.
import codeGs from '../apps-script/Code.gs?raw';
import * as pricing from './pricing.js';
import * as demoData from './demo-data.js';

const DB_KEY = 'hn_demo_db_v2';
const CACHE_KEY = 'hn_demo_cache_v2';
export const DEMO_ADMIN_PASSWORD = 'demo';

function chain(extra = {}) {
  const p = new Proxy(extra, { get: (t, k) => (k in t ? t[k] : () => p) });
  return p;
}

function makeSheet(name, data) {
  return chain({
    getName: () => name,
    getLastRow: () => data.length,
    getDataRange: () => ({ getValues: () => data.map((r) => [...r]) }),
    appendRow: (row) => data.push([...row]),
    getRange: (r, c) => chain({
      setValues(vals) {
        vals.forEach((row, i) => row.forEach((v, j) => {
          while (data.length < r + i) data.push([]);
          data[r - 1 + i][c - 1 + j] = v;
        }));
        return this;
      },
      setValue(v) {
        while (data.length < r) data.push([]);
        data[r - 1][c - 1] = v;
        return this;
      },
    }),
  });
}

function formatDate(d, tz, fmt) {
  const p = (n) => String(n).padStart(2, '0');
  return fmt.replace('yyyy', d.getFullYear()).replace('yy', String(d.getFullYear()).slice(2))
    .replace('MM', p(d.getMonth() + 1)).replace('dd', p(d.getDate())).replace('HH', p(d.getHours())).replace('mm', p(d.getMinutes()));
}

export function createDemoBackend() {
  const store = new Map();
  // Đọc lại trước mỗi yêu cầu: nhiều tab (web khách + admin) dùng chung một "Sheet" mà không ghi đè nhau
  const load = () => {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(DB_KEY) || 'null'); } catch { /* dữ liệu hỏng → tạo lại */ }
    store.clear();
    if (saved) for (const [n, d] of Object.entries(saved)) store.set(n, d);
    return Boolean(saved);
  };
  const saved = load();
  const save = () => localStorage.setItem(DB_KEY, JSON.stringify(Object.fromEntries(store)));

  const ss = chain({
    getSheetByName: (n) => (store.has(n) ? makeSheet(n, store.get(n)) : null),
    insertSheet: (n) => { store.set(n, []); return makeSheet(n, store.get(n)); },
    getSheets: () => [...store.keys()].map((n) => makeSheet(n, store.get(n))),
    getUrl: () => '#',
  });

  // Cache có hạn dùng, lưu localStorage để token admin không mất khi tải lại trang
  const readCache = () => { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch { return {}; } };
  const cache = {
    get(k) { const e = readCache()[k]; return e && e.exp > Date.now() ? e.v : null; },
    put(k, v, sec = 600) { const c = readCache(); c[k] = { v, exp: Date.now() + sec * 1000 }; localStorage.setItem(CACHE_KEY, JSON.stringify(c)); },
    remove(k) { const c = readCache(); delete c[k]; localStorage.setItem(CACHE_KEY, JSON.stringify(c)); },
  };

  const demoFolder = {
    getId: () => 'demo-folder',
    getFiles: () => ({ hasNext: () => false, next: () => null }),
    createFile: (blob) => ({ getId: () => 'demo', setSharing: () => {}, dataUrl: blob.dataUrl }),
  };
  const mocks = {
    SpreadsheetApp: chain({ getActive: () => ss, flush: () => {} }),
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === 'ADMIN_PASSWORD' ? DEMO_ADMIN_PASSWORD : null), setProperty: () => {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType: () => JSON.parse(s) }) },
    Utilities: {
      formatDate,
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // Bản demo chỉ cần so sánh bằng nhau, không cần băm thật
      computeDigest: (alg, s) => [...String(s)].map((ch) => ch.charCodeAt(0)),
      base64Decode: (b64) => ({ length: Math.floor(b64.length * 0.75), b64 }),
      newBlob: (bytes, type) => ({ dataUrl: `data:${type};base64,${bytes.b64}` }),
    },
    // Demo: "Drive" giữ ảnh dạng data URL ngay trong Sheet giả
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'anyone' }, Permission: { VIEW: 'view' },
      getFolderById: () => demoFolder, createFolder: () => demoFolder,
    },
    MailApp: { sendEmail: () => {} },
    Session: { getActiveUser: () => ({ getEmail: () => '' }) },
    console: { log: () => {}, error: (...a) => console.error(...a) },
  };
  const shared = { ...pricing, ...demoData };
  const names = [...Object.keys(mocks), ...Object.keys(shared)];
  // eslint-disable-next-line no-new-func
  const factory = new Function(...names, `${codeGs}\n;driveImageUrl_ = (file) => file.dataUrl;\nreturn { setup, doGet, doPost };`);
  const api = factory(...Object.values(mocks), ...Object.values(shared));
  if (!saved) { api.setup(); save(); }

  return {
    get(params) { load(); const r = api.doGet({ parameter: params }); save(); return r; },
    post(body) { load(); const r = api.doPost({ postData: { contents: JSON.stringify(body) } }); save(); return r; },
  };
}

export function resetDemo() {
  localStorage.removeItem(DB_KEY);
  localStorage.removeItem(CACHE_KEY);
}
