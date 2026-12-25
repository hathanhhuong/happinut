// URL Web App của Google Apps Script (Sheet "HappiNut").
// Có thể ghi đè bằng biến môi trường VITE_API_URL khi deploy (Netlify/Vercel).
// Để chuỗi rỗng ('') = chạy chế độ DEMO: dữ liệu mẫu, đơn hàng chỉ lưu trong trình duyệt.
const DEFAULT_API_URL = 'https://script.google.com/macros/s/AKfycby1wLzprpmfOOmzw3e2YU3Zdwo3IaZieUOWsMaaMOD6zpQFuCazxvByGe_yNyerj5gBRw/exec';

export const API_URL = import.meta.env.VITE_API_URL ?? DEFAULT_API_URL;

export const DEMO_MODE = !API_URL;
