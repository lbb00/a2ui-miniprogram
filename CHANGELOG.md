# Changelog

## 1.1.0

### Minor Changes

- 464653f: Add `subscribeInvalidation()` for deferred render tree evaluation on `<a2ui-surface>`, harden lazy `surface.instances` lifecycle and render error deduplication, reduce per-node render/diff allocations, fix `resolveDeep()` depth and DAG sibling handling, and make `scripts/benchmark-wechat-perf.js` isolate timings and report measured metrics.
- 420f501: Align with latest A2UI v1.0 protocol & conformance updates, add custom Foundation catalog (`a2ui-foundation-node`) and dispatcher example, fix deep-layer `styleIsolation` and narrow-screen flex overflow, modernize DevTools E2E tooling (`miniprogram-automator@0.13.0`, `miniprogram-simulate@1.7.0`), and enforce TypeScript (`miniprogram-api-typings`) typecheck in CI.

## 1.0.1

### Patch Changes

- 3f41ff5: Honor createSurface catalog aliases, assimilate renderer thenables, bound envelope nesting,
  suppress stale renderer RPC completions across surface/session teardown, reset session replay
  state, and align public TypeScript declarations with asynchronous processing.
  
  Clarify that registerCatalog stores descriptive metadata only, does not enforce authorization,
  and is not an access-control boundary. Remove unsupported runtime-verification/full-conformance
  claims and preserve existing dispatch behavior without introducing implicit deny policies.

## 1.0.0

### Major Changes

- **Official A2UI 1.0 Protocol Alignment**:
  - Support for the A2UI 1.0 message types and wire envelopes described below; this is not a claim of full specification conformance.
  - Transparent `agent_to_renderer` inbound wire envelope unwrapping (`createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`, `callRendererFunction`, `agentFunctionResponse`).
  - Standard `renderer_to_agent` outbound wire envelope wrapping with unified `wrapOutbound` gateway (`action`, `callAgentFunction`, `rendererFunctionResponse`, `error`).
- **Bidirectional Remote Procedure Call (RPC)**:
  - Added native `callAgentFunction` enabling renderer-to-agent remote function execution with automatic ID generation, promise-based resolution, and configurable timeout guards.
  - Added `agentFunctionResponse` processing mapping response payloads back to awaiting calls.
  - Comprehensive lifecycle-aware rejection cleanup on `clear()` (`CANCELLED`), `deleteSurface()` (`SURFACE_DELETED`), and `destroy()` (`DISPOSED`).
  - Transport validation with immediate `NO_TRANSPORT` error if no outbound listener is attached.
- **Copy-on-Write (CoW) Schema Normalization**:
  - Implemented high-performance zero-allocation normalization for pure 1.0 component definitions.
  - Automated migration from legacy 0.9 keys (`checks`, `catalogId`, `accessibility`, `metadata`) to 1.0 `@` notation (`@checks`, `@catalogId`, `@accessibility`, `@metadata`), with physical key sanitization.
  - Conflict arbitration giving precedence to 1.0 `@` fields without crashing the UI, accompanied by deduplicated warning notifications.
- **Data Binding & Dynamic List Template Enhancements**:
  - Standardized resolution of dynamic `@path` and `@call` expressions alongside legacy single-key bindings.
  - Native support for `@path` and `@componentId` in dynamic list templates (`children: { "@path": "...", "@componentId": "..." }`).
  - Standardized `@`-prefixed built-in function invocation (`@formatCurrency`, `@formatDate`, `@required`, etc.).
- **Multi-Catalog & Permissive Migration Architecture**:
  - Added `engine.registerCatalog(catalogId, def)` for catalog metadata registration only. It does not enforce authorization: `components`, `functions`, and `allowedCallers` are descriptive, not access-control lists. Applications must authorize untrusted requests before dispatching them to the engine.
  - Configurable `legacyOutbound` mode (enabled by default in 1.x) ensuring smooth backward compatibility with legacy agents while allowing strict 1.0 closed outputs.
  - Exported standard `A2UI_VERSION` (`1.0`) and `A2UI_MIME_TYPE` (`application/a2ui+json`).

## 0.2.0

### Minor Changes

- High-performance native WeChat Mini Program renderer benchmark verification suite:
  - Automated WXML DOM tree profiling across 43 catalog cases (average 25.4 nodes/case, peak 67 nodes, maximum depth 14 levels).
  - Granular differential patching (`computeTreePatches`) achieving up to 97.6% bandwidth reduction over full AST serialization.
  - Streaming frame coalescing (`wx.nextTick`) merging high-frequency LLM token emissions into smooth 60 FPS renders.
  - Input cursor protection preventing active input jumps while safely honoring external programmatic resets (`forceValueUpdate`).
  - Sub-millisecond data mutation pipeline (~0.10 ms logic thread execution time).
- Multi-round adversarial security and boundary audit:
  - Property deletion type safety in differential patching (defaulting deleted booleans to `false`, numbers/objects/arrays to `null`).
  - Strict RFC 6901 JSON Pointer array index validation (`/^(?:0|[1-9]\d*)$/`).
  - Hardened ReDoS quantifier analyzer against fixed repetitions `{n}` ($n > 5$).
  - Component unmount safety guards (`_isUnmounted`) preventing race conditions on detached instances.
- Documentation & Ecosystem:
  - Comprehensive Chinese documentation (`README.zh-CN.md`) with dual-language navigation.
  - Empirical host benchmark testbed specifications and mobile JSBridge serialization latency context.

## 0.1.1

### Patch Changes

- Release 0.1.1: documentation internationalization, clean DevTools preview screenshot, and OIDC Trusted Publishing support.

All notable changes to **a2ui-miniprogram** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-10-29

### Initial Production Open-Source Release

#### Core Engine & Protocol
- **A2UI v1.0 Specification Compliance**: Full alignment with `agent_to_renderer.json` and `renderer_to_agent.json` official specifications.
- **Taro Static Template Unrolling**: High-performance recursive rendering with `tmpl_0` through `tmpl_4` pre-compiled templates, with zero custom-component instance overhead for normal hierarchy depth.
- **Level Fallback Trampoline**: `<a2ui-surface-layer>` component safely breaking recursive depth limit (> 4 levels) without stack overflow.
- **Directional Patching & Cursor Jump Prevention**: `computeTreePatches` calculates minimal differential properties for `setData`, preventing native text input cursor resets during real-device typing.
- **A2UI Action & RPC Protocol**: Outbound action events with contextual dynamic path solving, standard structured error messages (`VALIDATION_FAILED`, `UNKNOWN_COMPONENT`, `EXECUTION_ERROR`, `UNALLOWED_PARENT`, `UNALLOWED_CHILD`, `UNKNOWN_FUNCTION`), and `callRendererFunction` client RPC support.

#### Security & Robustness
- **ReDoS Backtracking Defense**: Static analysis blocking catastrophic exponential and polynomial ReDoS patterns (`(a|a)+`, `(a+)+`, `.*a.*a.*a`, `^\d*\w*\d*\w*!$`), with group boundary delimiter recognition allowing safe recursive patterns.
- **Prototype Pollution Prevention**: `setIn` and `updateDataModel` deep sanitization filtering `__proto__`, `constructor`, and `prototype` across root replacements, child mutations, and array pushes.
- **Safe Rich Text & XSS Defense**: Safe markdown parser with HTML entity escaping, link URL protocol whitelist (`http/https`), and fenced code block support (`<pre><code class="a2ui-code-block">`).

#### Component Catalog
- **Basic Catalog Support**: `Card`, `Column`, `Row`, `Text`, `Button`, `TextField` (obscured password support), `ChoicePicker` (multi-selection, chips, native picker), `DateTimeInput` (ISO / UTC timezone conversion), `CheckBox`, `Slider`, `Divider`, `Image`, `Icon`, `Tabs`, `Modal`, `List` (vertical and horizontal scroll).
- **TypeScript Support**: Full TypeScript declarations in `index.d.ts` and `miniprogram/index.d.ts`.
