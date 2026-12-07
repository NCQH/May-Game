# ADR 0001 — Cờ tướng Rust/WASM POC

- **Ngày:** 2026-12-07
- **Trạng thái:** Rejected cho default; giữ JS engine
- **Phạm vi:** POC tách biệt, không nối vào game/UI

## Bối cảnh
Phase 3 yêu cầu thử Rust/WASM trên workload Cờ tướng và chỉ adopt nếu có lợi ích đo được, parity luật đạt.

## Kết quả
- Rust perft khớp JS: depth 1/2/3 = 44 / 1.920 / 79.666; depth 4 = 3.290.240 node.
- Wasm 27.009 byte (raw, chưa nén).
- Benchmark depth 4, cùng máy Linux, Node 24, Edge không liên quan:
  - JS: ~4,58M NPS (719 ms)
  - Rust wasm: ~2,94M NPS (1.118 ms)
  - Tỷ lệ: **0,64×** (Rust chậm hơn ~36%)

## Quyết định
Không tích hợp Rust/WASM vào Cờ tướng; giữ JS làm default. Không có thay đổi runtime/save/UI nên rollback không cần.

## Nếu mở lại
- Thay clone board trong `in_check` bằng attack map/bitboard.
- Benchmark lại cùng fixture; chỉ adopt khi ≥20% cải thiện median hoặc có ADR native-reuse.
- Không dùng kết quả POC này để tuyên bố Rust nhanh hơn JS.

## Tái lập
```bash
bash scripts/xiangqi/build-wasm.sh
node tests/xiangqi-wasm.test.cjs
node scripts/xiangqi/bench.cjs 4
```
