# BangBang Web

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
