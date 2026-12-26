# Happinut — Website bán hạt

Website tĩnh để khách xem sản phẩm và đặt hàng thật nhanh, kèm trang **Quản lý (Admin)** cho chủ shop.
Dữ liệu nằm trên **Google Sheet**, xử lý bằng **Google Apps Script**: không cần server, không mất phí.

- Khách **không phải đăng ký**. Số điện thoại là định danh; trình duyệt tự nhớ tên, SĐT, sổ địa chỉ cho lần sau.
- **Ưu đãi tự áp dụng** (vd giảm 6% đơn từ 350k). Mã riêng vẫn nhập được ở link "Có mã giảm giá?".
- **Phí ship tự tính theo nơi giao**: 3 chung cư ưu tiên → phường gần shop → nội thành → tỉnh khác.
- **Tồn kho theo gram**, tự trừ khi khách đặt, tự hoàn khi huỷ đơn.
- Khách tra cứu đơn bằng **mã đơn + SĐT**.

---

## 1. Chạy thử trên máy (chế độ DEMO)

```bash
npm install
npm test                    # kiểm thử logic giá + server + số liệu admin
VITE_API_URL= npm run dev   # chế độ DEMO, mở http://localhost:5173
```

Chế độ DEMO chạy **chính file `apps-script/Code.gs` ngay trong trình duyệt**, trên một Sheet giả lưu ở localStorage,
nên mọi thứ (đặt đơn, voucher, kho, admin) giống hệt bản thật.
- Admin demo: `http://localhost:5173/admin.html`, mật khẩu `demo`.
- Mã thử: `GIAM30K` (−30k, đơn từ 300k), `FREESHIP` (đơn từ 200k), `HETHAN` (hết hạn). `GIAM6` tự áp dụng.
- Xoá dữ liệu demo: DevTools → Application → Local Storage → xoá các khoá `hn_demo_*`.

## 2. Nối Google Sheet

### Sheet mới (trống)
1. Tạo Google Sheet → **Tiện ích mở rộng → Apps Script**.
2. Chạy `npm run build:gs`, dán toàn bộ `apps-script/AllInOne.gs` vào file `Code.gs` (xoá nội dung cũ).
3. Chọn hàm **`setup`** → **Chạy** → cấp quyền. Sheet sẽ có 7 trang kèm dữ liệu mẫu.
4. **Triển khai → Tùy chọn triển khai mới → Ứng dụng web**: *Thực thi*: **Tôi**, *Ai có quyền*: **Bất kỳ ai** → sao chép URL `…/exec`.
5. Dán URL vào `src/config.js` rồi push.

### Sheet đang dùng bản cũ → nâng cấp v1
1. Dán `apps-script/AllInOne.gs` mới vào Apps Script (thay toàn bộ).
2. Chọn hàm **`migrateV1`** → **Chạy**. Hàm này giữ nguyên dữ liệu và chạy lại nhiều lần vẫn an toàn. Nó sẽ:
   - đổi tồn kho `stock_250/stock_500` → `stock_g` (gram). Cột cũ được đổi tên `old_…`, xoá khi không cần.
   - thêm voucher `GIAM6`, sheet `Delivery_Zones`, `Order_Items`, `Stock_Transactions`.
   - đổi đơn "Mới" → "Chờ xác nhận". Xem nhật ký thực thi để biết sản phẩm nào cần nhập tồn tay.
3. **Triển khai → Quản lý các bản triển khai → ✏️ → Phiên bản: Mới → Triển khai** (URL giữ nguyên).

### Mật khẩu Admin
Apps Script → ⚙️ **Cài đặt dự án → Thuộc tính tập lệnh → Thêm thuộc tính**: tên `ADMIN_PASSWORD`, giá trị là mật khẩu của bạn
(nên dài từ 12 ký tự). Mật khẩu **không** nằm trong code hay Sheet. Sai 5 lần sẽ bị khoá 15 phút; phiên đăng nhập kéo dài 6 giờ.

### Ảnh sản phẩm
Thứ tự web chọn ảnh: cột `image_url` trong Sheet → ảnh trong `public/images/products/<mã>.webp` → ảnh mẫu theo loại hạt
(`public/images/stock/`) → ảnh tạm vẽ sẵn.

**Thư mục ảnh trên Google Drive** (cách khuyên dùng):
1. Apps Script → ⚙️ **Thuộc tính tập lệnh → Thêm thuộc tính**: tên `IMAGE_FOLDER_ID`, giá trị là đoạn mã cuối link thư mục
   (`drive.google.com/drive/folders/<đoạn này>`). Thư mục phải thuộc (hoặc cho phép chỉnh sửa) tài khoản sở hữu Apps Script.
   Không đặt thì lần tải ảnh đầu tiên sẽ tự tạo thư mục "Happinut – Ảnh sản phẩm".
2. Bỏ ảnh vào thư mục, **đặt tên file theo mã sản phẩm**: `mac-ca.jpg`, `hanh-nhan-bo.png`… (thêm đuôi `-2`, `-moi` cũng được;
   nhiều ảnh cùng mã thì lấy ảnh mới nhất). Ảnh to cũng được, Google tự thu nhỏ khi hiển thị.
3. Admin → Sản phẩm → **🖼️ Lấy ảnh từ Drive**. Web tự bật chia sẻ "ai có link được xem" cho ảnh đó và điền `image_url`.

Hoặc mở từng sản phẩm → **📷 Tải ảnh lên** (chụp thẳng từ điện thoại, lưu vào cùng thư mục).

**Ảnh trong repo**: bỏ ảnh vào `photos/` (tên theo mã sản phẩm) hoặc `photos/stock/` (tên theo loại: `hat-dieu`, `mac-ca`,
`oc-cho`, `hanh-nhan`, `de-cuoi`, `hat-bi`, `huong-duong`, `chia`, `granola`, `hat-mix`, `combo`, `xoai-say`, `khoai-say`; `hero-tet` cho banner)
rồi chạy `npm run images`. Thư mục `photos/` không đưa lên git; chỉ bản WebP đã nén trong `public/images/` được commit.

## 3. Web đang chạy ở đâu

- Web khách: **https://hathanhhuong.github.io/happinut/**
- Admin: **https://hathanhhuong.github.io/happinut/admin.html** (không có link nào trên web khách dẫn tới, không cho Google index)

GitHub Pages tự build lại mỗi lần push lên `main` (`.github/workflows/deploy.yml`: test → build → deploy).

---

## Quản lý hằng ngày: trang Admin

| Tab | Dùng để |
|---|---|
| **Tổng quan** | Đơn cần gọi xác nhận, cần chuẩn bị, cần giao hôm nay; doanh thu hôm nay/tháng; hàng sắp hết; tiền cần nhập thêm |
| **Đơn hàng** | 4 nhóm: Cần xác nhận / Chuẩn bị & giao / Hoàn tất / Đã huỷ. Nút Gọi, Xác nhận (chọn ngày giao), Đã chuẩn bị, Đang giao, Hoàn tất, Đã nhận tiền, Huỷ (bắt buộc lý do, tự hoàn kho). Mỗi thao tác được ghi lịch sử. |
| **Sản phẩm** | Thêm/sửa giá, ảnh, mô tả, combo; bật/tắt bán. Size nào giá = 0 thì không bán size đó. |
| **Kho** | Nhập hàng (gram + tổng tiền → tự tính giá vốn bình quân), báo hỏng, điều chỉnh; xem lịch sử nhập/xuất |
| **Khách** | Tổng hợp theo SĐT: số đơn, tổng đã mua, khách quen |
| **Báo cáo** | Doanh thu theo ngày/tháng, số đơn, giá trị TB, lãi gộp ước tính, sản phẩm bán chạy |

Doanh thu **chỉ tính đơn Hoàn tất**, theo ngày giao thực tế.

## Cấu hình trên Google Sheet

### Delivery_Zones: vùng giao hàng (xét theo `sort`)
| type | `match` | Ví dụ |
|---|---|---|
| `BUILDING` | (tên ở cột `name`) | 3 chung cư: giao tận căn hộ, `ship_fee` 0 |
| `WARD` | danh sách phường/xã, cách nhau dấu phẩy | Phường gần shop (~3km): `ship_fee` 0. **Hãy kiểm tra lại danh sách mẫu.** |
| `PROVINCE` | tên tỉnh | Hà Nội: `ship_fee` 25000, `freeship_min` 500000 |
| `DEFAULT` | — | Tỉnh khác: `ship_fee` 35000 |

`door_delivery` = giao tận căn hộ (độc lập với phí ship). `freeship_min` trống = không freeship theo ngưỡng.

### Vouchers
| Cột | Ý nghĩa |
|---|---|
| `type` | `PERCENT` (giảm %), `FIXED` (giảm số tiền), `FREESHIP` |
| `value` / `max_discount` | Số % hoặc số tiền / mức giảm tối đa cho PERCENT (trống = không giới hạn) |
| `min_order` | Tiền hàng tối thiểu |
| `auto` | `TRUE` = tự áp dụng, khách không cần nhập mã |
| `public` | `TRUE` = hiện trên thanh khuyến mãi |
| `max_uses` / `used_count`, `start_date` / `end_date` | Giới hạn lượt và thời gian (trống = không giới hạn) |

### Products (thêm cột v1)
`stock_g` tồn kho gram (trống = không theo dõi) · `low_stock_g` ngưỡng cảnh báo · `reorder_g` mức tồn mong muốn ·
`cost_per_kg` giá vốn (không gửi ra web khách) · `featured` nổi bật · `combo_items` vd `dieu-rang-muoi:200, mac-ca:150`

### Settings
`hotline`, `zalo`, `bank_id` / `account_no` / `account_name` (QR chuyển khoản), `notify_email` (nhận email đơn mới),
`default_lead_days` (ngày giao mặc định khi xác nhận = hôm nay + N).

## Cách tính tiền

```
tiền hàng   = Σ giá gói (ưu tiên giá sale) × số lượng
vùng giao   = chung cư → phường gần → tỉnh → mặc định
phí ship    = (freeship_min có và tiền hàng ≥ freeship_min) ? 0 : ship_fee của vùng
giảm giá    = mức lớn nhất trong các voucher auto hợp lệ và mã khách nhập (1 mã giảm tiền hàng / đơn)
              PERCENT làm tròn xuống 1.000₫, không vượt max_discount
FREESHIP    = phí ship về 0, được cộng cùng giảm giá
tổng        = tiền hàng − giảm giá + phí ship
tiết kiệm   = giảm giá + phí ship được miễn
```
Server **luôn tự tính lại** từ dữ liệu Sheet, không tin số tiền trình duyệt gửi lên. Mỗi lần mở trang thanh toán có một
`request_id`, nên khách bấm 2 lần hoặc mạng chập chờn cũng không tạo đơn trùng.

## Cấu trúc code

```
*.html                    index, shop, product, checkout, success, track, about, policy, admin
src/pricing.js            nghiệp vụ dùng chung web + server: giá, vùng giao, voucher, tồn kho
src/demo-data.js          dữ liệu mẫu (setup() trên Sheet dùng chính dữ liệu này)
src/api.js                gọi Apps Script; tự chuyển sang DEMO khi chưa có URL
src/demo-backend.js       chạy Code.gs trong trình duyệt cho chế độ DEMO
src/admin/stats.js        số liệu tổng quan, khách hàng, báo cáo
src/pages/, src/ui/       giao diện
apps-script/Code.gs       backend (API khách + admin, setup, migrateV1)
apps-script/AllInOne.gs   TỰ SINH (Code.gs + pricing + demo-data) bằng `npm run build:gs`, bản để dán lên Apps Script
tests/                    kiểm thử (chạy Code.gs trong Sheet giả lập)
```
