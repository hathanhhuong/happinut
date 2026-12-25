// Dán URL Web App của Google Apps Script vào đây (dạng https://script.google.com/macros/s/XXXX/exec).
// Để trống = chạy chế độ DEMO: dùng dữ liệu mẫu, đơn hàng chỉ lưu trong trình duyệt.
// Có thể đặt qua biến môi trường VITE_API_URL khi deploy (Netlify/Vercel).
export const API_URL = import.meta.env.VITE_API_URL || '';

export const DEMO_MODE = !API_URL;
