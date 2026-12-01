# Bang Bang Web

Bản PvE/PvP chạy trực tiếp trên web: client HTML5 gốc + JS engine tĩnh + fake socket, không cần Python server. Dùng trên Cloudflare Pages hoặc localhost. Service worker lưu đủ tài nguyên trước khi mở màn hình chọn người chơi.

## Chạy local

```bash
node scripts/bangbang/serve.cjs
```

Mở:

```text
http://127.0.0.1:18086/games/bangbang/html5/
```

`scripts/bangbang/serve.cjs` maps `/html5/*` → `games/bangbang/html5/*` và `/rez/*` → `games/bangbang/rez/*`, đồng thời set COOP/COEP để SharedArrayBuffer hoạt động.

## Chọn người chơi

- Tải đủ tài nguyên rồi chọn hồ sơ có sẵn hoặc bấm **Thêm người chơi** để đặt tên, chọn ngoại hình và vào sảnh.
- Bấm **Đổi người chơi** ở sảnh để quay lại danh sách. Mỗi hồ sơ có tiến độ PvE và túi đồ riêng trong IndexedDB; không hỗ trợ chơi đồng thời.
- Nhân vật và save cũ giữ nguyên ở hồ sơ đầu tiên. Tài nguyên dùng chung giữa tất cả hồ sơ trên cùng một trình duyệt.

## Cấu trúc

- `html5/index.html` — entry web + màn hình boot + màn hình tạo nhân vật
- `html5/shim.js` — thay `fetch`/`WebSocket` bằng Worker + SAB; ghép catalog bị split; RPC tạo nhân vật
- `html5/static-server/worker.js` — JS engine mặc định: lobby, PvE 49 map, PvP với bot
- `html5/static-server/engine/` — arena, tank actions, PvE/PvP rules, `tank-visuals.json`
- `html5/static-server/migrate/` — chuyển save SQLite cũ sang hồ sơ JS; chỉ khởi tạo sql.js khi tìm thấy save cũ
- `html5/*.partN` — phần của catalog lớn (>25 MiB), ghép nguyên bytes bởi shim
- `html5/` + `rez/` — client/asset đã trim theo request thực tế của map 201 + lobby

## Giới hạn / lưu ý

- Asset: **~18,6k file / ~2,6 GB**; tất cả file < 25 MiB; vẫn dưới 20.000 file của Pages Free.
- Đã thêm asset **tank + màn hình game**, sound, char, xml/module, avatar/icon/map/npc/swf đầy đủ, gồm PvP (`assets_m5`, `gui_summer`).
- **Chỉ cắt logic** của bạn bè, cộng đồng, chat, nạp tiền/recharge/VIP ad; **UI vẫn giữ nguyên** (nút disabled/“chưa mở”, panel chat trang trí). Giữ PvE/lobby/garage/shop/postmatch và toàn bộ map/tank.
- `m5_asset_catalog` bị bỏ vì không có JS reference; `m4_asset_catalog` được giữ lại.
- PvE: 49 map, objective chương 2–9, thưởng/cấp/thẻ lực lượng, mở thành phố. PvP: phòng bot, 91 tank, 7 mode. Guild/economy vẫn là UI hiện có nhưng chưa nối đầy đủ.
- Quyền phân phối asset đã được người duy trì xác nhận.

## Cache

- Lần đầu cần khoảng **2,72 GB** dung lượng trình duyệt. Màn hình chọn người chơi chỉ mở sau khi toàn bộ tài nguyên trong manifest đã được lưu vào Cache Storage.
- Nếu tải lỗi hoặc hết dung lượng, nút **Thử lại** giữ phần đã lưu và tiếp tục phần còn thiếu. Chế độ ẩn danh có thể không đủ hạn mức.
- Khi phát hành bản mới, tăng phiên bản đồng bộ trong `startup.js`, `sw.js`, `build-cache-manifest.cjs` và URL boot tương ứng rồi tạo lại manifest bằng `node scripts/bangbang/build-cache-manifest.cjs`.

## Deploy riêng (Cloudflare Pages)

- Project: `may-game-bangbang`
- URL: https://may-game-bangbang.pages.dev/games/bangbang/html5/
- Build: `bash scripts/bangbang/build-site.sh` (tạo `.bangbang-site`)
- Deploy: `bash scripts/bangbang/deploy.sh may-game-bangbang`
- Workflow: `.github/workflows/bangbang.yml` (`workflow_dispatch` + push `games/bangbang/**`, `scripts/bangbang/**`, `sw.js`)
- Site chính `may-game` chỉ còn card catalog và redirect cũ; asset BangBang không còn nằm trong deployment chính.

## M6 static JS engine

- `static-server/worker.js` dựng lobby bằng frame AUTH/GATE đã chụp.
- PvE: 49 map thường, objective chương 2–9, thưởng/cấp/thẻ lực lượng, mở thành phố, túi đồ.
- PvP: phòng bot 1001, map 19, 7 mode (kill/occupy/base/cow/death/escort/world boss), 91 tank.
- Save SQLite cũ được migrate sang `pve-profile`/`pve-bag` trước khi worker đọc IndexedDB.
- `tank-visuals.json` chọn ngoại hình có trong catalog M6; ngoại hình 0/không hỗ trợ fallback về base skin.
- Frame golden nằm ở `html5/static-server/frames.json` (AUTH S901/S906, GATE S1005/S1016/S1100/S1150/S1455/S1454/S1351/S1350/S1045).

## M7 hardening

- `engine/pve-all-maps.test.js` — 49 map: dữ liệu chuẩn hóa + 190 background/sky/minimap/gui có file và `status: ready`.
- `perf/smoke.cjs` — tạo nhân vật → sảnh → PvE map 201 (render `supported`) → PvP room → chọn tank → PvP scene (render `supported`) → reload ấm.
- `perf/migrate-e2e.cjs` — seed DB SQLite mô phỏng vào IndexedDB, kiểm tra hồ sơ và túi đồ được chuyển đúng, reload không nhân đôi.
- Workflow `bangbang.yml` chạy các check trên trước bước deploy production.

## Test local

`npm test` chạy các check tĩnh. Browser: `node games/bangbang/html5/static-server/perf/smoke.cjs` và `node games/bangbang/html5/static-server/perf/migrate-e2e.cjs` (cần Playwright Chromium). Ảnh tham chiếu: `assets/covers/bangbang.webp`.
