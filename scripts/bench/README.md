# Benchmark harness (Phase 0)

Đo baseline trang chính, một mini-game và Bang Bang (cold install + warm offline).
Không dùng debug API production; chỉ mở trang thật và lấy metric từ browser.

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/microsoft-edge \
  node scripts/bench/run.cjs --scenario all --samples 3 --duration-ms 3000
```

| Tham số | Mặc định | Ý nghĩa |
|---|---|---|
| `--scenario` | `all` | `home`, `mini` (2048), `bangbang`, hoặc `all` |
| `--samples` | `3` | Số lần lặp cho home/mini; BangBang luôn 1 lần vì full-install nặng |
| `--duration-ms` | `3000` | Thời gian lấy frame interval bằng `requestAnimationFrame` |
| `--out` | `test-results/bench` | Thư mục JSON + screenshot |
| `--port` | `18086` | Port `scripts/bangbang/serve.cjs` |

## Metric

- `readyMs`: từ `goto` đến `load` (home/mini) hoặc overlay chọn người chơi hiện (BangBang).
- `coldMs` / `warmOfflineMs`: BangBang full-install và reload offline từ cache.
- `frameMs`: p50/p95/p99/max của khoảng cách rAF; `over20ms` đếm frame > 20 ms.
- `domNodes`, `heapBytes` (`performance.memory`, chỉ Chromium), `longTasks`.
- `navigation`, `paint`, `resources.transferBytes`: chỉ request do page phát sinh.
  Fetch trong Service Worker **không** nằm trong Resource Timing của page, nên không
  dùng số này cho tổng byte full-install; dùng manifest cho con số đó.
- `cache`: cache content-addressed của Bang Bang và số entry sau khi gate mở.

## Giới hạn

- Headless Linux + Edge; không đại diện Windows/GPU/mobile thật.
- Không đo GPU timing, draw call hay browser-process RAM.
- PvP/PvE frame chưa có trong harness này; dùng `perf/smoke.cjs` cho chức năng.
- Playwright xoá `test-results/` khi chạy browser suite; lưu kết quả baseline ra ngoài nếu cần giữ lâu dài.

## So sánh baseline

```bash
node scripts/bench/compare.cjs baseline.json candidate.json --tolerance 0.2
```

So sánh median `coldMs`/`readyMs` theo scenario; thoát mã 1 nếu scenario tệ hơn quá tolerance (mặc định 20%). Dùng cùng fixture/viewport/DPR/máy; không so sánh khác điều kiện.
