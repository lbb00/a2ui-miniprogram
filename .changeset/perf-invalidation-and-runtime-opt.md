---
"a2ui-miniprogram": minor
---

Add `subscribeInvalidation()` for deferred render tree evaluation on `<a2ui-surface>`, harden lazy `surface.instances` lifecycle and render error deduplication, reduce per-node render/diff allocations, fix `resolveDeep()` depth and DAG sibling handling, and make `scripts/benchmark-wechat-perf.js` isolate timings and report measured metrics.
