# Đối chiếu trang Bang Bang Unit (Ruffle) — 07/12/2026

- Trang: https://bangbangunit.unitglobalvn.com/game_ruffle (đăng nhập; đọc qua CDP trên profile tạm, không lấy mật khẩu).
- Manifest: `ui-classic/cache/30d85b4b29aa3c37/rez/manifest-*.xml` (zlib), **32.383 logical key**.
- So với `games/bangbang/rez`: **19.264 unique value thiếu** (gui_summer 4.536, tank 4.558, swf 3.206, icon 2.603, map 994…).
- Catalog của MayGame tham chiếu 164 asset thiếu file; đã tải **104 file non-SWF (4,66 MB)** vào `rez/` và bỏ qua 60 SWF vì build artifact loại SWF (source-only).
- Không thể thêm toàn bộ 19.264 asset: vượt giới hạn 20.000 file Cloudflare và không có nhu cầu runtime.

## Khác biệt logic đáng chú ý (từ help/news/rank công khai)
- Tài khoản online, phiên 7 ngày, rank Top 100, top tank/badge; MayGame là offline local.
- Lần đầu ~15 MB và tải theo nhu cầu; MayGame yêu cầu full-install ~2,8 GB trước khi chơi.
- 3 tank khởi đầu; MayGame cấp garage theo save/seed offline.
- Phòng PvP có mã phòng, mời bạn, chỗ trống bot; MayGame chỉ phòng bot cục bộ.
- Phím Q kỹ năng thêm, Z/X/C tín hiệu nhanh, F phun sơn, B về nhà; input MayGame mới có di chuyển + slot kỹ năng cấu hình.
- Bán mọi vật phẩm lấy Xu Khóa; thuốc giải rơi từ quái độc chương 7–9; thành tựu/huy hiệu; cân bằng tank/boss và nhiều fix laser/cổng chương 5–9.
- Các mục trên là **khác biệt cần port**, chưa phải cam kết đã có trong bản static.

## Giới hạn
- Trang tham khảo là bản Ruffle online, không phải cùng engine; không dùng số liệu/cấu hình của họ làm native authority.
- Asset tải về giữ nguyên byte; cần kiểm tra quyền phân phối trước khi đưa lên production (chủ dự án xác nhận quyền asset hiện tại).
