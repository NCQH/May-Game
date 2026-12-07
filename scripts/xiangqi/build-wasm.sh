#!/usr/bin/env bash
# Build the Phase 3 POC into an ignored artifact directory.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
target=/tmp/xiangqi-target
out="$root/test-results/xiangqi"
cargo build --release --target wasm32-unknown-unknown \
  --manifest-path "$root/crates/xiangqi-core/Cargo.toml" --target-dir "$target"
mkdir -p "$out"
cp "$target/wasm32-unknown-unknown/release/xiangqi_core.wasm" "$out/"
ls -l "$out/xiangqi_core.wasm"
