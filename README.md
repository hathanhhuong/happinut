# Happinut — Website bán hạt

Website tĩnh để khách xem sản phẩm, đặt hàng, áp voucher và thanh toán (COD hoặc chuyển khoản QR).
Bạn quản lý **sản phẩm, voucher, đơn hàng trên Google Sheet**: không cần server, không mất phí.

Khách **không phải đăng ký/đăng nhập**. Số điện thoại là định danh. Trình duyệt của khách tự nhớ tên, SĐT và sổ địa chỉ cho lần sau.
Khách tra cứu đơn bằng **mã đơn + SĐT**.

---

## 1. Chạy thử trên máy (chế độ DEMO)

```bash
npm install
npm run dev        # mở http://localhost:5173
npm test           # kiểm thử logic tính giá + server
```

Khi chưa nối Google Sheet, web chạy **chế độ DEMO**: dùng dữ liệu mẫu trong `src/demo-data.js`, đơn hàng chỉ lưu trong trình duyệt.
Mã thử: `GIAM30K` (−30k, đơn từ 300k), `FREESHIP` (đơn từ 200k), `HETHAN` (mã đã hết hạn).

## 2. Nối Google Sheet (chạy thật)

1. Tạo một Google Sheet mới, đặt tên ví dụ **Happinut Admin**.
2. Menu **Tiện ích mở rộng → Apps Script**.
3. Trong trình soạn Apps Script:
   - Dán nội dung `apps-script/Code.gs` vào file `Code.gs`.
   - Bấm **+ → Tập lệnh**, đặt tên `Shared`, dán nội dung `apps-script/Shared.gs`.
   - (Tuỳ chọn) **Cài đặt dự án → Hiện tệp kê khai appsscript.json**, dán nội dung `apps-script/appsscript.json`.
4. Chọn hàm **`setup`** → bấm **Chạy** → cấp quyền. Sheet sẽ có 4 trang: `Products`, `Vouchers`, `Orders`, `Settings` kèm dữ liệu mẫu.
5. Bấm **Triển khai → Tùy chọn triển khai mới → Ứng dụng web**:
   - *Thực thi dưới dạng*: **Tôi**
   - *Người có quyền truy cập*: **Bất kỳ ai**
   - Bấm Triển khai và **sao chép URL** (dạng `https://script.google.com/macros/s/…/exec`).
6. Dán URL đó vào `src/config.js` (hoặc đặt biến môi trường `VITE_API_URL` khi deploy).

> Sau mỗi lần sửa code Apps Script: **Triển khai → Quản lý các bản triển khai → ✏️ → Phiên bản: Mới → Triển khai** (URL giữ nguyên).

## 3. Web đang chạy ở đâu

**https://hathanhhuong.github.io/happinut/**: GitHub Pages, tự cập nhật mỗi lần push lên nhánh `main`
(xem `.github/workflows/deploy.yml`: chạy test → build → deploy; tab *Actions* trên GitHub để xem tiến trình).

URL Apps Script mặc định nằm trong `src/config.js`. Nếu deploy lại Apps Script ra URL mới thì sửa ở đó rồi push.

Muốn dùng Netlify / Vercel / Cloudflare Pages thay thế: build command `npm run build`, thư mục `dist`
(có thể đặt biến môi trường `VITE_API_URL` để ghi đè URL Apps Script).

---

## Quản lý hằng ngày trên Google Sheet

### Products: mỗi loại hạt là 1 dòng
| Cột | Ý nghĩa |
|---|---|
| `id` | Mã không dấu, không trùng (vd `dieu-rang-muoi`). Đừng đổi sau khi đã bán. |
| `price_250`, `price_500` | Giá gói 250g / 500g |
| `sale_250`, `sale_500` | Giá khuyến mãi (để trống nếu không giảm). Web tự hiện nhãn "Giảm giá". |
| `stock_250`, `stock_500` | Số gói còn. **Để trống = không giới hạn**. `0` = hết hàng. Có số thì mỗi đơn tự trừ. |
| `image_url` | Link ảnh (để trống thì web vẽ ảnh tạm). Có thể up ảnh lên Imgur/Cloudinary rồi dán link. |
| `active` | `FALSE` để ẩn sản phẩm |
| `sort` | Số nhỏ hiện trước (8 sản phẩm đầu lên trang chủ) |

### Vouchers: tung mã mới = thêm 1 dòng
| Cột | Ý nghĩa |
|---|---|
| `type` | `FIXED` (giảm số tiền) hoặc `FREESHIP` (miễn phí ship) |
| `value` | Số tiền giảm (với FIXED) |
| `min_order` | Tiền hàng tối thiểu để dùng mã |
| `max_uses` / `used_count` | Giới hạn lượt dùng (trống = không giới hạn) / số lượt đã dùng (tự tăng) |
| `start_date` / `end_date` | Thời gian áp dụng (trống = không giới hạn). Ngày cuối vẫn dùng được. |
| `public` | `TRUE` để hiện mã trên thanh thông báo đầu trang. `FALSE` = mã bí mật (gửi riêng qua Zalo/Facebook). |

### Orders: đơn hàng tự đổ về
- Đổi cột **status**: Mới → Đã xác nhận → Đang giao → Hoàn tất (hoặc Huỷ). Khách tra cứu sẽ thấy ngay.
- Tick ô **paid** khi đã nhận chuyển khoản.
- Lọc theo cột **phone** để xem lịch sử mua của khách quen.

### Settings
`ship_fee` (phí ship), `freeship_threshold` (mức miễn phí ship), `hotline`, `zalo`, thông tin ngân hàng cho QR
(`bank_id`: mã ngân hàng như `VCB`, `TCB`, `MB`, `ACB`…; `account_no`; `account_name`),
`notify_email`: email nhận thông báo mỗi khi có đơn mới.

> Sửa Sheet xong, web cập nhật gần như ngay (cache tối đa 1 phút).

---

## Cách tính tiền

```
tiền hàng = Σ (giá gói theo size, ưu tiên giá sale) × số lượng
phí ship  = tiền hàng ≥ freeship_threshold ? 0 : ship_fee
voucher   = FIXED: giảm min(value, tiền hàng) · FREESHIP: giảm bằng phí ship   (1 mã / đơn)
tổng      = tiền hàng + phí ship − giảm giá
```
Server (Apps Script) **luôn tự tính lại** từ giá trên Sheet, không tin số tiền trình duyệt gửi lên.

## Cấu trúc code

```
*.html                  các trang: index, shop, product, checkout, success, track, about, policy
src/pricing.js          logic tính giá (dùng chung web + server)
src/api.js              gọi Apps Script; tự chuyển sang DEMO khi chưa có URL
src/cart.js             giỏ hàng (localStorage)
src/customer.js         ghi nhớ thông tin khách trên trình duyệt
src/data/vn-address.json  34 tỉnh/thành → 3.321 phường/xã (đơn vị hành chính từ 01/07/2025)
src/ui/, src/pages/     giao diện
apps-script/Code.gs     backend
apps-script/Shared.gs   TỰ SINH từ src/pricing.js + src/demo-data.js: chạy `npm run build:gs` sau khi sửa 2 file đó
tests/                  kiểm thử (chạy Code.gs trong Sheet giả lập)
```
