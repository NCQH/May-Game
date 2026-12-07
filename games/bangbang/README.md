# Bang Bang Web

Bản PvE/PvP chạy trực tiếp trên web: client HTML5 gốc + JS engine tĩnh + fake socket, không cần Python server. Dùng trên Cloudflare Pages hoặc localhost. Service worker lưu đủ tài nguyên trước khi mở màn hình chọn người chơi.

## Trạng thái — v45 live, v46 chờ phát hành

- v45 (economy/shop và motion/halo) đã live. v46 bổ sung phòng PvP ngẫu nhiên với map và tank bot được bốc khi tạo phòng, tên bot theo tank; chưa push/deploy.
- [Chơi live](https://may-game-bangbang.pages.dev/games/bangbang/html5/) · [Có gì mới và ảnh kiểm thử](https://may-game-bangbang.pages.dev/games/bangbang/html5/changelog.html) · [Lịch sử phiên bản](CHANGELOG.md).
- Economy/shop offline: mua, bán, mở hộp cố định/ngẫu nhiên, feed và dismantle trợ thủ. Preview không đổi dữ liệu; xác nhận lưu receipt cùng số dư/túi đồ, thử lại dùng kết quả đã lưu.
- Hộp ngẫu nhiên: 10% thưởng chính / 90% nguyên liệu; nếu đã sở hữu thưởng chính duy nhất thì giữ nguyên hộp, không reroll.
- Đồ họa: chọn **Theo hệ thống / Đầy đủ / Giảm chuyển động**, áp dụng ngay và lưu cục bộ; giữ tín hiệu halo khi giảm chuyển động.
- Đây là engine và dữ liệu cục bộ, không phải backend authoritative hoặc multiplayer online. Guild, ranked/online và world boss chưa hoàn thiện; công thức nâng phẩm/rank/pity trợ thủ chưa đạt đầy đủ native parity.

## Đồ họa trận — PixiJS production

- `vendor/pixi/pixi.mjs` pin **PixiJS 7.4.3** (MIT, LICENSE kèm theo), không CDN.
- `pixi_surface.js` thay backend textured-quad: world + overlay Canvas2D-style được vẽ bằng Pixi Sprite/Graphics/Text; `BattleView`, input, asset store và DOM HUD giữ nguyên.
- Mặc định `auto` dùng Pixi WebGL; `canvas` fallback Canvas2D, `legacy` WebGL cũ để rollback trong Cài đặt → Đồ họa.
- Gate: `npm run test:renderer-parity` (pixel legacy vs Pixi) và `npm run bench:renderer` (throughput). Full-install smoke kiểm backend `Pixi WebGL`.
- Cache/version vẫn là `bangbang-web-v46` trong working tree; cần bump release khi phát hành thay đổi renderer.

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

- Manifest v46 có **18.768 file hash**, không hash chính manifest. Chỉ số build 18.773 file trước đó thuộc artifact v45 vì builder lấy từ `HEAD`, không lấy diff chưa commit; cần đo lại artifact v46 sau commit. Các file tài nguyên dưới 25 MiB. Số file artifact, file hash và URL alias trong manifest là các đại lượng khác nhau.
- Đã thêm asset **tank + màn hình game**, sound, char, xml/module, avatar/icon/map/npc/swf đầy đủ, gồm PvP (`assets_m5`, `gui_summer`).
- **Chỉ cắt logic** của bạn bè, cộng đồng, chat, nạp tiền/recharge/VIP ad; **UI vẫn giữ nguyên** (nút disabled/“chưa mở”, panel chat trang trí). Giữ PvE/lobby/garage/shop/postmatch và toàn bộ map/tank.
- `m5_asset_catalog` bị bỏ vì không có JS reference; `m4_asset_catalog` được giữ lại.
- PvE: 49 map, objective chương 2–9, thưởng/cấp/thẻ lực lượng, mở thành phố. PvP: phòng bot, 91 tank; không phải phòng online. Economy/shop v45 đã nối các flow nêu trên; Guild và world boss vẫn chưa hoàn thiện. Các test fixture không chứng nhận tự chơi hoàn tất toàn bộ 49 màn.
- Quyền phân phối asset đã được người duy trì xác nhận.

## Cache

- Lần đầu lưu khoảng **2,79 GB** tài nguyên, cần thêm dung lượng cho metadata/save và overhead trình duyệt. Chỉ mở chọn người chơi sau khi lưu đủ manifest; không lazy-load hoặc tải nền khi chơi.
- Cache theo SHA-256 dùng lại file không đổi giữa các release; file mới được kiểm hash trước khi lưu. Không xoá cache cũ hoặc save đầu lượt cập nhật.
- Tự chọn 2/4/8/12 request đồng thời theo thiết bị/mạng, giới hạn xử lý hash; hiển thị tốc độ, byte nhận và số file dùng lại.
- Nếu tải lỗi hoặc hết dung lượng, nút **Thử lại** giữ phần đã lưu và tiếp tục phần còn thiếu. Chế độ ẩn danh có thể không đủ hạn mức; không xoá site data để chữa lỗi vì có thể mất save.
- Khi phát hành: đồng bộ release trong `startup.js` và `build-cache-manifest.cjs`, URL boot ở `index.html` và alias JS/CSS có version nếu đổi. SW định tuyến theo manifest/pin release, không có số cache hardcode để tăng theo mỗi release. Tạo lại manifest **sau mọi chỉnh sửa tài nguyên** bằng `node scripts/bangbang/build-cache-manifest.cjs`, rồi kiểm hash; không hash chính manifest.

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
- Nền M6 có phòng bot 1001/map 19 và các mode kill/occupy/base/cow/death/escort, 91 tank. World boss chưa hoàn thiện và đang gated; không coi tên mode trong catalog là bằng chứng hỗ trợ đầy đủ.
- Save SQLite cũ được migrate sang `pve-profile`/`pve-bag` trước khi worker đọc IndexedDB.
- `tank-visuals.json` chọn ngoại hình có trong catalog M6; ngoại hình 0/không hỗ trợ fallback về base skin.
- Frame golden nằm ở `html5/static-server/frames.json` (AUTH S901/S906, GATE S1005/S1016/S1100/S1150/S1455/S1454/S1351/S1350/S1045).

## M7 hardening

- `engine/pve-all-maps.test.js` — 49 map: dữ liệu chuẩn hóa + 190 background/sky/minimap/gui có file và `status: ready`.
- `perf/smoke.cjs` — tạo nhân vật → sảnh → PvE map 201 (render `supported`) → PvP room → chọn tank → PvP scene (render `supported`) → reload ấm.
- `perf/migrate-e2e.cjs` — seed DB SQLite mô phỏng vào IndexedDB, kiểm tra hồ sơ và túi đồ được chuyển đúng, reload không nhân đôi.
- Workflow `bangbang.yml` chạy các check trên trước bước deploy production.

## Test local

`npm test` chạy các check tĩnh. Các lệnh CI nằm trong `.github/workflows/bangbang.yml`. Browser cần dependency Playwright đã cài; có thể dùng Chromium hoặc Edge có sẵn qua `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.

```bash
node games/bangbang/html5/static-server/engine/economy.test.js
node games/bangbang/html5/static-server/engine/shop.test.js
node games/bangbang/html5/static-server/perf/review-regression.cjs
node games/bangbang/html5/static-server/engine/motion-policy.test.js
node games/bangbang/html5/static-server/perf/motion-regression.cjs
node games/bangbang/html5/static-server/perf/halo-fallback.test.cjs
node games/bangbang/html5/static-server/perf/asset-cache.test.cjs

# Hồ sơ tạm riêng, full-install; không dùng save người chơi.
export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/microsoft-edge
export PERF_TIMEOUT=600000
node games/bangbang/html5/static-server/perf/smoke.cjs
node games/bangbang/html5/static-server/perf/migrate-e2e.cjs
node games/bangbang/html5/static-server/perf/smoke.cjs --economy-shop
node games/bangbang/html5/static-server/perf/smoke.cjs --economy-flows
node games/bangbang/html5/static-server/perf/smoke.cjs --economy-flows --random-main
```

### Bằng chứng v45 và giới hạn

- 24/24 lệnh regression trước release pass sau khi đồng bộ manifest; các test trong workflow CI pass trên commit `328b636d`. Motion/halo và economy UI được chạy bổ sung trên đúng commit đã push; không phải mọi flag UI đều có trong CI mặc định.
- UI kiểm tra feed level 1→2, dismantle gỡ helper/+10 cash, bán đồ, hộp cố định, từ chối hộp random khi đã sở hữu thưởng chính và giữ hộp. RNG thật đã chạy trúng nhánh nguyên liệu; `--random-main` ép đầu vào RNG **chỉ trong worker fixture** để kiểm tra nhận Chim Lửa, tiêu đúng một hộp và cấp đúng receipt. Không dùng test này để khẳng định xác suất thực nghiệm 10%.
- Edge headless Linux không phải test Windows/GPU hoặc thiết bị di động thật. Fixture chỉ chuẩn bị tài nguyên/ownership, handler và giao dịch vẫn dùng code production.
- Live đã kiểm byte của HTML/startup/manifest/module/ảnh/SW và COOP/COEP; browser kiểm boot và gate không mở khi thiếu manifest. Không chạy lại full-install toàn bộ trên domain live; CI/local đã kiểm flow full-install, PvE/PvP và warm reload.
- Deploy v45 qua CI production hiện có, không qua preview/promote riêng. Cloudflare báo upload 27 file, dùng lại 18.744 file; không có số byte upload thực tế trong log.

Ảnh kiểm thử ở `html5/assets/releases/v45/`; ảnh bìa catalog: `assets/covers/bangbang.webp`.
