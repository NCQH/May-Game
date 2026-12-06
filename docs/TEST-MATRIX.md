# Game test matrix (R5 evidence)

| Game | Rule/unit fixture | Browser flow | Known gap |
|---|---|---|---|
| Tetris | `tests/tetris-check.cjs` (7-bag, kicks, lock, hold, record validation) | `tests/browser/arcade.spec.js` (pause, menu, resize) | T-spin fixture not exhaustive |
| Pikachu | state/save tests in `tests/browser/arcade.spec.js` | pending-match commit, restart cancel, layout | no stable path-property fixture yet |
| Flappy Bird | `tests/flappy-check.cjs` (gravity, hitbox, clock) | `tests/browser/arcade.spec.js` layout/pause | refresh-rate matrix limited |
| Snake | `tests/snake-check.cjs` (queue, collision, food) | `tests/browser/snake.spec.js` (pause, reload, swipe) | full-board edge in browser |
| 2048 | `tests/2048-check.cjs` (merge/spawn/win/undo) | `tests/browser/2048.spec.js` (win, confirm, resize) | property conservation is sampled |
| Dò mìn | `tests/do-min-check.cjs` (reveal, flag, timer) | `tests/browser/do-min.spec.js` | long-press matrix |
| Phá gạch | `tests/pha-gach-check.cjs` (collision, power-up) | `tests/browser/pha-gach.spec.js` | high-speed corner sweep |
| Ô ăn quan | `tests/o-an-quan-check.cjs` (rules, AI) | `tests/browser/o-an-quan.spec.js` | animation cancel |
| Cờ caro | `tests/co-caro-check.cjs` (win patterns, AI) | `tests/browser/co-caro.spec.js` | overline variant fixture |
| Cờ tướng | `tests/co-tuong-check.cjs` (perft, repetition, legality) | `tests/browser/co-tuong.spec.js` | tournament long-check/chase |
| PvZ | `tests/pvz-*` (trim, chunk, storage) | `tests/browser/pvz-chunk.spec.js` | no gameplay replay |
| Bang Bang | `static-server/engine/*` + `pvp-room.test.js` + `perf/review-regression.cjs` | `perf/smoke.cjs`, `perf/migrate-e2e.cjs`, save/cache tests | 49-map playthrough not complete |

Cross-cutting:
- Search/continue/status: `tests/catalog-check.cjs`.
- Save failure/tab conflict: `tests/browser/save-status.spec.js`.
- Save backup/restore: `tests/browser/save-backup.spec.js`.
- Offline shell + light game: `tests/browser/offline-shell.spec.js`.
- Global settings/reduced motion: `tests/browser/settings.spec.js`, `a11y.spec.js`.
- Bang Bang release id: `scripts/bangbang/check-release-version.cjs`.
- Baseline perf: `scripts/bench/run.cjs`, `docs/BASELINE.md`.

A green fixture does not prove a full playthrough. Gaps above remain explicit backlog.
