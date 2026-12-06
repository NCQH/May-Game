# Máy Game

Thư viện game cổ điển tiếng Việt, chơi trực tiếp trên trình duyệt.

**[Chơi Máy Game](https://may-game.pages.dev/)**

## Game

- **Tetris** — xếp khối và hoàn thành hàng.
- **Pikachu** — nối các cặp hình giống nhau.
- **Flappy Bird** — bay qua các cột và tránh va chạm.
- **Plants vs. Zombies GOTY** — trồng cây phòng thủ trước zombie.
- **Ô ăn quan** — trò dân gian rải quân, ăn dân và ăn quan; đấu máy hoặc hai người.
- **Cờ caro** — xếp năm quân liền hàng; đấu máy hoặc hai người.
- **Cờ tướng** — luật cờ tướng cơ bản (hòa khi lặp thế hoặc 60 nước không ăn quân); đấu máy hoặc hai người.
- **Rắn săn mồi** — ăn mồi để dài ra, tránh cắn vào thân.
- **2048** — trượt và gộp các ô cùng số.
- **Dò mìn** — mở hết ô an toàn nhờ các con số gợi ý.
- **Phá gạch** — đỡ bóng phá hết gạch qua từng màn.
- **[Bang Bang v45](https://may-game-bangbang.pages.dev/games/bangbang/html5/)** — PvE xe tăng, PvP với bot, cửa hàng/túi đồ/trợ thủ offline; site riêng với full-install trước khi chơi.

## Đóng góp và phát triển

Mỗi game nằm trong `games/` và được đăng ký trong `games.json`.

- [Quy chuẩn giao diện](./STYLE.md) — style chung cho game hiện tại và game mới.
- [Hướng dẫn đóng góp](./CONTRIBUTING.md) và [hướng dẫn trên website](./contribute.html).
- [Danh sách người đóng góp](./contributors.html).
- [Build và vận hành PvZ GOTY](./games/pvz-goty/README.md) — chi tiết engine WebAssembly, tài nguyên và triển khai.
- [Build, cache, kiểm thử và giới hạn BangBang v45](./games/bangbang/README.md) · [changelog](./games/bangbang/html5/changelog.html).

## Tiến trình và asset

Các game lưu điểm/tiến trình bằng `localStorage`; PvZ và hồ sơ/tiến độ/giao dịch BangBang lưu bằng IndexedDB. BangBang dùng Cache Storage cho tài nguyên, `localStorage` cho danh sách hồ sơ và một số cài đặt. Dữ liệu nằm trên trình duyệt của thiết bị hiện tại, không đồng bộ giữa các thiết bị; xoá site data có thể mất save.

Nguồn và giấy phép asset được ghi trong [ASSETS.md](./ASSETS.md).
