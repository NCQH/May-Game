# BangBang Web

## v52 — 2026-12-08 — Nhân vật mới, nhiệm vụ và bot cùng cấp tank

- Nhân vật tạo mới bắt đầu **Lv1**, chỉ có **Pegasus Lv3**, ví tân thủ và quest log; hồ sơ cũ giữ nguyên.
- Lên cấp bằng nhiệm vụ/PvE/PvP; EXP được lưu qua reload; **PvP bot dùng đúng cấp tank chính**.
- Garage hiển thị đủ tank, tank chưa mở ở dạng khóa; skin chưa sở hữu để dành làm phần thưởng/shop.
- Panel nhiệm vụ dùng asset native, 140 quest offline (chính/phụ) có điều kiện, tiến độ và nhận EXP/bạc/vật phẩm.
- Thay 12 asset UI còn chữ Hán bằng bản Việt/neutral; 294 asset source-only không tham chiếu được giữ nguyên.

## v48 — 2026-12-07 — Rollback renderer mặc định

- A/B trong trận thật (cùng map 19, cùng phòng bot): Pixi ~66 ms/frame (~15 FPS) so với WebGL cũ ~16,7 ms (~60 FPS); p99 Pixi tới 100 ms.
- Chuyển mặc định về **WebGL cũ**; Pixi chỉ còn là lựa chọn thử nghiệm trong Cài đặt → Đồ họa.
- Không đổi luật chơi, save, kinh tế hay dữ liệu; Canvas 2D vẫn là fallback tương thích.

## v47 — 2026-12-07 — Renderer Pixi production

- Thay lớp vẽ trận bằng PixiJS 7.4.3 vendored: thế giới, hiệu ứng và lớp chữ/minimap đều qua Pixi; HUD/nút giữ nguyên.
- Mặc định dùng Pixi WebGL; vẫn chọn được WebGL cũ hoặc Canvas 2D trong Cài đặt → Đồ họa để tương thích/rollback.
- Thêm parity test pixel legacy↔Pixi và benchmark throughput; full-install smoke xác nhận backend `Pixi WebGL`.
- Không đổi luật chơi, input, save, kinh tế hay dữ liệu tài nguyên.

Ảnh Edge headless, hồ sơ test riêng:

![Phòng PvP trước trận](html5/assets/releases/v47/room.png)
![Trận PvP render bằng Pixi](html5/assets/releases/v47/battle.png)

## v46 — 2026-12-04 — PvP ngẫu nhiên

- Trong Tạo phòng, chọn PvP ngẫu nhiên để bốc một trong 10 map PK cùng tank bot khác nhau.
- Tên bot lấy theo tên gốc của tank; số bot mỗi phe và cấp bot vẫn theo thiết lập.
- Map và đội hình được giữ từ phòng chờ vào trận. PvP chọn map thủ công vẫn hoạt động.
- Đây là trận với bot cục bộ, không phải multiplayer online.

Ảnh kiểm thử Edge headless, hồ sơ riêng:

![Thiết lập map và tank bot ngẫu nhiên](html5/assets/releases/v46/setup.png)
![Phòng với tên bot lấy từ tank](html5/assets/releases/v46/room.png)
![Trận PvP với đội hình đã chọn](html5/assets/releases/v46/battle.png)

## v45 — 2026-12-04 — Cửa hàng, trợ thủ và chuyển động

- Mua vật phẩm, bán đồ, cho trợ thủ ăn và phân giải trợ thủ bằng số dư đang có; kiểm tra trước khi xác nhận.
- Mở hộp cố định và hộp ngẫu nhiên; hiển thị thưởng chính 10% / nguyên liệu 90%, giữ nguyên hộp nếu đã sở hữu thưởng chính duy nhất.
- Giao dịch được lưu cùng túi đồ và số dư, khôi phục kết quả khi thử lại hoặc tải lại trang.
- Thêm lựa chọn chuyển động Theo hệ thống / Đầy đủ / Giảm chuyển động; giữ dấu hiệu hào quang khi giảm chuyển động.
- Tiếp tục tải đủ tài nguyên trước khi chơi và dùng lại các file không đổi; không xoá hồ sơ cũ.

### Ảnh kiểm thử giao diện

Edge headless, hồ sơ test riêng. Ảnh nhận Chim Lửa dùng đầu vào RNG cố định để kiểm tra nhánh thưởng chính, không phải bằng chứng đo tỉ lệ rơi.

![Xem trước hộp ngẫu nhiên](html5/assets/releases/v45/random-preview.png)
![Nhận phần thưởng chính Chim Lửa](html5/assets/releases/v45/random-committed.png)

## v44 — 2026-12-02

- Sửa collision của cổng/script gate khi hạ hoặc mở; cập nhật client và engine để đi xuyên được.
- Đồng bộ packet gỡ gate khi chuyển stage PvE; sửa các barrier cửa công tắc ở map 402/403/406.
- Huỷ tiến độ giữ xe nâng/công sự nếu tank bị khoá điều khiển, mất đường nhìn hoặc đổi mạng.


## v43 — 2026-12-01

- Cập nhật tài nguyên theo SHA-256: dùng lại file không đổi thay vì xoá cache và tải toàn bộ lại.
- Tự chọn 2/4/8/12 luồng tải theo thiết bị và mạng; giới hạn xử lý hash để giảm áp lực RAM.
- Hiển thị tốc độ MB/s, dung lượng nhận và số file dùng lại trong màn hình tải.
- Vẫn yêu cầu tải đủ mọi tài nguyên trước khi chơi; giữ cache cũ khi cập nhật chưa hoàn tất và không xoá save.
- Cache cũ được kiểm tra hash trước khi tái sử dụng; lần chuyển đổi đầu có thêm thời gian kiểm tra dữ liệu local.

## v42 — 2026-12-01

- Sửa vật cản phá được, collision và vị trí xuất hiện; đồng bộ dự đoán di chuyển với engine.
- Bổ sung bò, xe mỏ, totem, Robo, mascot, robot wave, portal, địa hỏa, phóng xạ, tháp điện và lốc.
- Bổ sung thử thách Tù Trưởng Maya, ổ nhện và tầm nhìn bụi cỏ.
- Sửa tiến trình chương 1, checkpoint, puzzle bom, xe nâng và công sự PvE.
- Sửa phân luồng skill NPC: hỗ trợ, laser, tự nổ, lob/radiation, điện lan, transport và plague.
- Bảo vệ giao dịch lưu cục bộ, khôi phục gara/túi đồ và các thao tác nhân vật; cải thiện cài tài nguyên và chơi offline.

### Phạm vi kiểm chứng

Regression engine/bridge production và Chromium dùng hồ sơ test riêng. Một số ca bố trí vị trí hoặc tăng tốc combat bằng fixture; không phải chứng nhận tự chơi hoàn tất toàn bộ 49 màn. AI né hazard/chọn đường portal và một số công thức skill vẫn cần đối chiếu thêm. Economy/shop đợt 6 chưa mở.
