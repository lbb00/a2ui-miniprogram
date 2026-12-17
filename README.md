# a2ui-miniprogram

WeChat Mini Program renderer for the [A2UI (Agent-to-User Interface)](https://github.com/a2ui-project/a2ui) v1.0 specification.

English | [简体中文](README.zh-CN.md)

[![npm version](https://img.shields.io/npm/v/a2ui-miniprogram.svg)](https://www.npmjs.com/package/a2ui-miniprogram)
[![CI](https://github.com/lbb00/a2ui-miniprogram/actions/workflows/ci.yml/badge.svg)](https://github.com/lbb00/a2ui-miniprogram/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<img src="assets/screenshots/agent-preview.png" alt="a2ui-miniprogram preview" width="320" />

## Overview

`a2ui-miniprogram` parses A2UI v1.0 payloads in the Mini Program logic thread (`A2UIEngine`) and renders them inside `<a2ui-surface>` using native WXML components (`view`, `text`, `rich-text`, `input`, `picker`, `scroll-view`, `video`).

- **Protocol & Data Binding**: Supports A2UI v1.0 lifecycle messages (`createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`), `agent_to_renderer` / `renderer_to_agent` wire envelopes, `@`-prefixed keys (`@path`, `@call`, `@checks`, `@catalogId`, `@accessibility`, `@metadata`), JSON Pointer addressing, and copy-on-write normalization for v0.9 fields.
- **Dual-Thread Updates**: Batches streaming updates on `wx.nextTick`, computes path-level `setData` diffs via `computeTreePatches`, and skips overwriting the active focused input during local typing.
- **Catalogs & Extensions**: Covers all 18 Basic Catalog components, includes an opt-in Foundation Catalog v1.0-alpha extension (`miniprogram/catalogs/foundation/index.js` + `<a2ui-foundation-node>`), and supports custom components via `componentGenerics`.
- **Bidirectional RPC & Capabilities**: Supports `callRendererFunction` / `rendererFunctionResponse`, `callAgentFunction` / `agentFunctionResponse`, and `createRendererCapabilities()`.
- **Requirements**: WeChat Mini Program Base Library `>= 2.14.0` (Node.js `>= 22.0.0` for local tests and tooling).

## Installation

```bash
npm install a2ui-miniprogram
```

In WeChat DevTools, run **Tools -> Build npm** before compiling.

## Quick Start

### 1. Register the surface component

In your page config (for example `pages/index/index.json`):

```json
{
  "usingComponents": {
    "a2ui-surface": "a2ui-miniprogram/components/a2ui-surface/a2ui-surface"
  }
}
```

### 2. Add it to the page template

```html
<a2ui-surface
  id="main-surface"
  surfaceId="user_form"
  bind:action="onAction"
  bind:inputChange="onInputChange"
/>
```

### 3. Connect `A2UIEngine` in the page script

```js
import { A2UIEngine } from 'a2ui-miniprogram';

Page({
  onLoad() {
    this.engine = new A2UIEngine();

    this.engine.onOutboundMessage((msg) => {
      // Forward user actions and RPC responses to your agent backend
      console.log('outbound:', msg);
    });
  },

  onReady() {
    const surface = this.selectComponent('#main-surface');
    if (surface) {
      surface.setEngine(this.engine);
    }

    this.engine.process([
      {
        version: 'v1.0',
        createSurface: {
          surfaceId: 'user_form',
          dataModel: { username: '' },
        },
      },
      {
        version: 'v1.0',
        updateComponents: {
          surfaceId: 'user_form',
          components: [
            { id: 'root', component: 'Card', children: ['col'] },
            { id: 'col', component: 'Column', children: ['title', 'input_name', 'submit_btn'] },
            { id: 'title', component: 'Text', text: 'Sign In', variant: 'title' },
            { id: 'input_name', component: 'TextField', label: 'Username', value: { '@path': '/username' } },
            {
              id: 'submit_btn',
              component: 'Button',
              text: 'Submit',
              variant: 'primary',
              action: {
                event: {
                  name: 'submit_form',
                  context: { user: { '@path': '/username' } },
                },
              },
            },
          ],
        },
      },
    ]);
  },

  onUnload() {
    if (this.engine) {
      this.engine.destroy();
    }
  },

  onAction(e) {
    console.log('action:', e.detail);
  },

  onInputChange(e) {
    console.log('inputChange:', e.detail);
  },
});
```

Runnable examples are in [examples/agent-chat](examples/agent-chat/) (chat loop with local mock and DeepSeek Function Calling) and [examples/custom-chart-dispatcher](examples/custom-chart-dispatcher/) (custom charts + Foundation Catalog components).

## Supported Components

All 18 Basic Catalog components in A2UI v1.0 are rendered natively:

| Component | Implementation | Notes |
| :--- | :--- | :--- |
| `Card` | `view.a2ui-card` | Container with padding, radius, and shadow tokens |
| `Column` | `view.a2ui-column` | Vertical flex container (`align`, `justify`) |
| `Row` | `view.a2ui-row` | Horizontal flex container (`weight`, `align`, `justify`) |
| `List` | `scroll-view` | Vertical or horizontal scrollable list |
| `Text` | `text` / `rich-text` | Variants and sanitized inline/block Markdown |
| `Image` | `image` | Supports `fit`, lazy loading, and WebP |
| `Icon` | `text.a2ui-icon` | Built-in icon set and SVG path icons |
| `Video` | `video` | Native video player with poster and controls |
| `AudioPlayer` | `view.a2ui-audio-card` | Audio playback controls with track metadata |
| `Button` | `button.a2ui-btn` | `primary`, `outlined`, `borderless`, `disabled` states |
| `TextField` | `input.a2ui-input` | Text input with `@checks` validation and two-way binding |
| `ChoicePicker` | `picker` / chips / `checkbox-group` | Single or multiple selection, optional filter input |
| `DateTimeInput` | `picker` (`date` / `time`) | Date/time selection with ISO UTC / local conversion |
| `CheckBox` | `checkbox-group` | Boolean checkbox toggle |
| `Slider` | `slider` | Range slider (`min`, `max`, `step`) |
| `Divider` | `view.a2ui-divider` | Visual divider |
| `Tabs` | `scroll-view` + tab bar | Tabbed container with local `uiState` switching |
| `Modal` | `view.a2ui-modal-mask` | Overlay dialog with trigger and backdrop close |

## Custom Components & Slots

### Layout slots

`<a2ui-surface>` exposes three named slots: `header`, `empty`, and `footer`.

```html
<a2ui-surface surfaceId="my_surface">
  <view slot="header" wx:if="{{isThinking}}">Generating...</view>
  <view slot="footer">
    <button size="mini" bindtap="onQuickReply">Retry</button>
  </view>
</a2ui-surface>
```

### Custom node dispatcher (`componentGenerics`)

Bind `generic:a2ui-custom-node` on `<a2ui-surface>` to route custom or Foundation Catalog component names:

```html
<a2ui-surface
  surfaceId="dashboard"
  generic:a2ui-custom-node="custom-dispatcher"
/>
```

```html
<!-- custom-dispatcher.wxml -->
<my-chart wx:if="{{node.component === 'BarChart'}}" node="{{node}}" surfaceId="{{surfaceId}}" />
<a2ui-foundation-node
  wx:else
  node="{{node}}"
  surfaceId="{{surfaceId}}"
  uiState="{{uiState}}"
  scope="{{scope}}"
/>
```

Use `a2uiCustomBehavior` in custom components to emit A2UI action and input events back to `<a2ui-surface>`, and embed `<a2ui-node-slot>` to render nested `children` inside custom container components. See [examples/custom-chart-dispatcher](examples/custom-chart-dispatcher/) for the complete setup.

## Theming

Customize styles via CSS custom properties on `page`:

```css
page {
  --a2ui-color-primary: #07c160;
  --a2ui-color-on-primary: #ffffff;
  --a2ui-color-surface: #ffffff;
  --a2ui-card-border-radius: 20rpx;
  --a2ui-card-box-shadow: 0 4rpx 20rpx rgba(0, 0, 0, 0.06);
  --a2ui-color-border: rgba(0, 0, 0, 0.08);
}
```

Built-in themes are available in [miniprogram/themes/theme-default.wxss](miniprogram/themes/theme-default.wxss) and [miniprogram/themes/theme-purple.wxss](miniprogram/themes/theme-purple.wxss). `<a2ui-surface>` also accepts a `darkMode` boolean property.

## Security & Trust Model

- **Catalog metadata boundary**: `engine.registerCatalog(catalogId, def)` stores descriptive catalog metadata only and **does not enforce authorization**. Its `components`, `functions`, and `allowedCallers` fields are not access-control lists. Applications must authenticate and authorize untrusted requests before passing them to the engine. Protocol support is not a claim of full specification conformance.
- **Sanitization**: Blocks prototype-pollution path keys (`__proto__`, `constructor`, `prototype`), validates user regex checks against catastrophic backtracking (`isSafeRegex`), and sanitizes URLs and Markdown HTML tags before rendering.
- **Lifecycle cleanup**: On `detached`, `<a2ui-surface>` cancels scheduled frame ticks, detaches engine listeners, and destroys active audio contexts; `engine.destroy()` rejects pending RPC promises (`DISPOSED`).

## API Reference

### `A2UIEngine`

```ts
import { A2UIEngine, createRendererCapabilities } from 'a2ui-miniprogram';

const engine = new A2UIEngine();

engine.process(messages);
const tree = engine.getRenderTree('surface_id');
const unsubscribe = engine.onOutboundMessage((msg) => { /* ... */ });

engine.registerComponent('BarChart');
engine.registerRendererFunction('customFn', (args) => ({ ok: true, args }));

const capabilities = createRendererCapabilities();
const patches = engine.computeTreePatches(oldTree, newTree, 'localRenderTree');

engine.destroy();
```

Full type declarations are in [miniprogram/index.d.ts](miniprogram/index.d.ts) and [index.d.ts](index.d.ts).

### `<a2ui-surface>`

**Properties & Methods**

| Name | Kind | Default | Description |
| :--- | :--- | :--- | :--- |
| `surfaceId` | `String` | `""` | Target surface ID |
| `conversationId` | `String` | `""` | Resets local view state when changed |
| `sessionId` | `String` | `""` | Resets local view state when changed |
| `renderTree` | `Object` | `null` | Standalone resolved render tree input |
| `messages` | `Array` | `[]` | Declarative A2UI message stream input |
| `emptyHint` | `String` | `""` | Placeholder text when the surface is empty |
| `darkMode` | `Boolean` | `false` | Enables `.a2ui-dark` surface styling |
| `setEngine(engine)` | `Method` | - | Attach an external `A2UIEngine` instance |
| `setRenderTree(tree)` | `Method` | - | Update the render tree directly |
| `resetSession()` | `Method` | - | Reset local UI state while keeping the attached engine |
| `clear(keepExternalEngine)` | `Method` | - | Clear render tree, audio contexts, and local state |

**Events**

| Event | `e.detail` | Description |
| :--- | :--- | :--- |
| `bind:action` | `{ surfaceId, componentId, action, eventMessage }` | Component action triggered |
| `bind:inputChange` | `{ surfaceId, componentId, path, value }` | Input value updated |
| `bind:rendered` | `{ surfaceId }` | Surface finished applying a render update |
| `bind:outbound` | Outbound protocol message | Outbound message emitted by the surface or attached engine |
| `bind:error` | `{ version, error }` | Protocol validation or runtime error |

## Development

```bash
npm run lint           # oxlint
npm run typecheck      # TypeScript checks against public .d.ts declarations
npm test               # Unit, catalog, security, performance, and simulation suites
npm run test:sim       # Headless surface automator test
npm run test:simulate  # miniprogram-simulate component E2E test
npm run test:e2e       # Real WeChat DevTools automator E2E (strict)
npm run bench          # Logic-thread performance benchmark
```

Architecture notes and generator details are in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
