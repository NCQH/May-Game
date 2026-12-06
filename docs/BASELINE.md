# Phase 0 baseline — May-Game / Bang Bang v46

> Ngày đo: 2026-12-06 (UTC) · Baseline commit: `2aae3895` · Tag: `baseline-v46-2026-12-05`
> Môi trường: Linux x64, Node v24.21.0, Microsoft Edge 158.0.4370.61, headless, 1600×900 @ DPR 1.
> Đây là baseline cục bộ, không phải benchmark production đa thiết bị.

## 1. Artifact và phạm vi

| Hạng mục | Giá trị |
|---|---|
| Commit | `2aae389528bba5440727c2219321465c4696b8c9` |
| Artifact `build-site.sh` | 18.776 file · 2.801.488.623 byte (2.671,71 MiB) |
| File lớn nhất | `assets_m82/cosmetic_big_2900012_e9be85729c5a.webp` · 24.960.918 byte (< 25 MiB) |
| Manifest Bang Bang v46 | 18.768 file hash · `bytes` 2.796.074.259 (số liệu manifest) |
| Giới hạn Cloudflare Pages Free | 20.000 file/site · 25 MiB/file; không có trần tổng dung lượng công bố |

`build-site.sh` dùng `git archive HEAD`; build từ worktree có diff chưa commit sẽ **không** phản ánh các diff đó.

## 2. Kiểm thử nền (BASE-02)

| Lệnh | Kết quả |
|---|---|
| `npm ci` | pass, 3 package |
| `npm run check` | pass |
| `npm test` | pass (18 checks + PvZ/Cloudflare checks) |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/microsoft-edge npm run test:browser` | **99 passed** tại baseline; **107 passed** sau R1/R3/R4 (save-status, 2048 confirm, library, offline shell + light game, save backup) |

Log: `test-results/bench/static-tests.log`, `test-results/bench/browser-tests.log`.
Lưu ý: Playwright xoá `test-results/` mỗi lần chạy, nên log benchmark cần lưu ngoài thư mục này nếu chạy lại browser suite.

## 3. Benchmark baseline (BASE-03/04/05)

Lệnh: `node scripts/bench/run.cjs --scenario all --samples 3 --duration-ms 3000`
Kết quả JSON: `test-results/bench/baseline-*.json` (một lần chạy; sample count ghi trong file).

| Scenario | Median ready | Frame p95 | DOM | Transfer (page) | Long tasks |
|---|---|---|---|---|---|
| Homepage (`/`) | 609 ms | 16,67 ms | 86 | 92.137 B | 0 |
| 2048 (`/games/2048/`) | 511 ms | 16,67 ms | 119 | 57.135 B | 0 |
| Bang Bang cold install → overlay | **40,9 s** | 16,67 ms | 371 | 117.523.298 B* | — |
| Bang Bang warm reload offline → overlay | **1,5 s** | — | — | — | — |

\* Chỉ request do page phát sinh; fetch trong Service Worker không xuất hiện trong Resource Timing của page, nên **không** dùng số này làm tổng byte full-install. Full-install byte lấy từ manifest (2.796.074.259 B).

Bang Bang cold: cache `bangbang-assets-sha256-v1` có 14.827 entry sau khi overlay mở (content-addressed nên ít hơn số path). Heap JS 73,6 MB. Warm offline có một lỗi `ERR_INTERNET_DISCONNECTED` dự kiến do reload khi offline; gate vẫn mở từ cache.

### Chưa đo / N/A

- Windows, Android, iOS thật; Firefox/WebKit.
- GPU timing, draw calls, browser-process RAM; chỉ có JS heap (không phải tổng RAM).
- PvP/PvE frame và 10 trận liên tiếp trong harness này — `perf/smoke.cjs` đã phủ chức năng nhưng chưa lưu metric baseline riêng.
- CPU profiling có hệ thống; mới có long-task và frame interval.

## 4. Fixture (BASE-06)

- Screenshot: `test-results/bench/home-*.png`, `2048-*.png`, `bangbang-cold.png`, `bangbang-warm-offline.png`.
- Metric JSON: `test-results/bench/baseline-*.json`.
- Fixture save/gameplay/input chuyên sâu (replay, audio trace) **chưa tạo**; cần bổ sung trước khi port engine.

## 5. License audit (BASE-08)

| Phạm vi | Trạng thái | Ghi chú |
|---|---|---|
| Code repo | **Không có LICENSE ở root** | Cần chủ dự án xác nhận trước khi tuyên bố giấy phép cho code |
| Kenney assets | CC0 1.0, có LICENSE | `assets/kenney/LICENSE.txt` |
| Flappy assets | MIT, có LICENSE | `games/flappy-bird/assets/LICENSE` |
| Pikachu | Cho phép theo xác nhận maintainer, không license mở | Không gán MIT/CC0 |
| Fonts Chakra Petch / Be Vietnam Pro | SIL OFL 1.1 | Trang chính tải Google Fonts; Bang Bang tự host nếu có |
| PvZ engine | LGPL-3.0-or-later + LicenseRef-PopCap | Giữ LICENSE/COPYING/source.zip khi phân phối |
| PvZ GOTY assets | Theo xác nhận maintainer; engine license không cấp quyền asset | Cần rà trước release thương mại |
| Ảnh bìa game thương mại | Dùng nhận diện catalog, không thuộc MIT | Giữ ghi chú hiện có trong `ASSETS.md` |

Đây là ghi nhận kỹ thuật, không phải tư vấn pháp lý. **Chủ dự án xác nhận ngày 07/12/2026: license hiện tại OK**, không còn blocker trong phạm vi phân phối hiện tại. Nếu mở rộng thương mại hóa/ads/bán pack, cần rà lại riêng.

## 6. Tái lập

```bash
npm ci
npm run check && npm test
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/microsoft-edge npm run test:browser
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/microsoft-edge node scripts/bench/run.cjs --scenario all --samples 3
```

Định nghĩa metric và tham số cố định: `scripts/bench/README.md`.
