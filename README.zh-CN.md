# a2ui-miniprogram

[A2UI (Agent-to-User Interface)](https://github.com/a2ui-project/a2ui) v1.0 规范的微信小程序原生渲染器。

[English](README.md) | 简体中文

[![npm version](https://img.shields.io/npm/v/a2ui-miniprogram.svg)](https://www.npmjs.com/package/a2ui-miniprogram)
[![CI](https://github.com/lbb00/a2ui-miniprogram/actions/workflows/ci.yml/badge.svg)](https://github.com/lbb00/a2ui-miniprogram/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<img src="assets/screenshots/agent-preview.png" alt="a2ui-miniprogram 预览图" width="320" />

## 概述

`a2ui-miniprogram` 在小程序逻辑层（`A2UIEngine`）解析 A2UI v1.0 消息并维护渲染树，通过 `<a2ui-surface>` 映射为微信原生组件（`view`、`text`、`rich-text`、`input`、`picker`、`scroll-view`、`video` 等）。

- **协议与数据绑定**：支持 A2UI v1.0 消息（`createSurface`、`updateComponents`、`updateDataModel`、`deleteSurface`）、`agent_to_renderer` / `renderer_to_agent` 顶层信封、`@` 前缀键（`@path`、`@call`、`@checks`、`@catalogId`、`@accessibility`、`@metadata`）、JSON Pointer 寻址，以及 v0.9 遗留字段的写时复制兼容归一化。
- **双线程差量更新**：通过 `wx.nextTick` 合并流式更新，使用 `computeTreePatches` 计算路径级 `setData` 补丁，并在用户输入过程中跳过回写当前聚焦输入框的值。
- **组件目录与扩展**：内置全部 18 个 A2UI v1.0 基础组件，提供按需引入的 Foundation Catalog v1.0-alpha 扩展（`miniprogram/catalogs/foundation/index.js` 与 `<a2ui-foundation-node>`），并支持通过 `componentGenerics` 接入业务自定义组件。
- **双向 RPC 与能力声明**：支持 `callRendererFunction` / `rendererFunctionResponse`、`callAgentFunction` / `agentFunctionResponse` 与 `createRendererCapabilities()`。
- **运行要求**：微信小程序基础库 `>= 2.14.0`（本地测试与工具链需要 Node.js `>= 22.0.0`）。

## 安装

```bash
npm install a2ui-miniprogram
```

在微信开发者工具中执行 **工具 -> 构建 npm** 后即可编译使用。

## 快速上手

### 1. 注册页面组件

在页面配置（如 `pages/index/index.json`）中声明：

```json
{
  "usingComponents": {
    "a2ui-surface": "a2ui-miniprogram/components/a2ui-surface/a2ui-surface"
  }
}
```

### 2. 在模板中放置画布

```html
<a2ui-surface
  id="main-surface"
  surfaceId="user_form"
  bind:action="onAction"
  bind:inputChange="onInputChange"
/>
```

### 3. 在页面脚本中绑定 `A2UIEngine`

```js
import { A2UIEngine } from 'a2ui-miniprogram';

Page({
  onLoad() {
    this.engine = new A2UIEngine();

    this.engine.onOutboundMessage((msg) => {
      // 将用户操作或 RPC 响应发送给后端 Agent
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
            { id: 'title', component: 'Text', text: '登录', variant: 'title' },
            { id: 'input_name', component: 'TextField', label: '用户名', value: { '@path': '/username' } },
            {
              id: 'submit_btn',
              component: 'Button',
              text: '提交',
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

完整可运行示例见 [examples/agent-chat](examples/agent-chat/)（包含本地仿真与 DeepSeek Function Calling 对话）和 [examples/custom-chart-dispatcher](examples/custom-chart-dispatcher/)（自定义图表与 Foundation Catalog 组件示例）。

## 支持组件

覆盖 A2UI v1.0 Basic Catalog 全部 18 个标准组件：

| 组件 | 小程序实现 | 说明 |
| :--- | :--- | :--- |
| `Card` | `view.a2ui-card` | 卡片容器，读取内边距、圆角与阴影变量 |
| `Column` | `view.a2ui-column` | 纵向 Flex 容器（支持 `align`、`justify`） |
| `Row` | `view.a2ui-row` | 横向 Flex 容器（支持 `weight`、`align`、`justify`） |
| `List` | `scroll-view` | 纵向或横向滚动列表 |
| `Text` | `text` / `rich-text` | 文本样式变体与过滤后的行内/块级 Markdown |
| `Image` | `image` | 支持 `fit`、懒加载与 WebP |
| `Icon` | `text.a2ui-icon` | 内置图标集与 SVG 路径图标 |
| `Video` | `video` | 原生视频播放器，支持封面图与控制条 |
| `AudioPlayer` | `view.a2ui-audio-card` | 音频播放控制卡片与曲目信息 |
| `Button` | `button.a2ui-btn` | 支持 `primary`、`outlined`、`borderless` 与 `disabled` |
| `TextField` | `input.a2ui-input` | 输入框，支持 `@checks` 校验与双向数据绑定 |
| `ChoicePicker` | `picker` / 标签芯片 / `checkbox-group` | 单选或多选，支持搜索过滤 |
| `DateTimeInput` | `picker`（`date` / `time`） | 日期与时间选择，支持 ISO UTC 与本地时间转换 |
| `CheckBox` | `checkbox-group` | 布尔值勾选开关 |
| `Slider` | `slider` | 范围滑块（`min`、`max`、`step`） |
| `Divider` | `view.a2ui-divider` | 分割线 |
| `Tabs` | `scroll-view` + 标签栏 | 标签页切换容器，本地维护 `uiState` |
| `Modal` | `view.a2ui-modal-mask` | 弹窗容器，支持触发器与蒙层关闭 |

## 自定义组件与插槽

### 布局插槽

`<a2ui-surface>` 提供三个具名插槽：`header`、`empty`、`footer`。

```html
<a2ui-surface surfaceId="my_surface">
  <view slot="header" wx:if="{{isThinking}}">正在生成...</view>
  <view slot="footer">
    <button size="mini" bindtap="onQuickReply">重试</button>
  </view>
</a2ui-surface>
```

### 自定义节点分发（`componentGenerics`）

在 `<a2ui-surface>` 上绑定 `generic:a2ui-custom-node` 即可接入业务自定义组件或 Foundation Catalog 组件：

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

在自定义组件中引入 `a2uiCustomBehavior` 可向 `<a2ui-surface>` 派发动作和输入事件；容器型自定义组件可在模板内嵌入 `<a2ui-node-slot>` 渲染子节点。具体用法见 [examples/custom-chart-dispatcher](examples/custom-chart-dispatcher/)。

## 主题定制

可在 `page` 选择器下覆盖 CSS 变量：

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

仓库内置了默认主题 [miniprogram/themes/theme-default.wxss](miniprogram/themes/theme-default.wxss) 与蓝紫主题 [miniprogram/themes/theme-purple.wxss](miniprogram/themes/theme-purple.wxss)。`<a2ui-surface>` 也支持通过布尔属性 `darkMode` 切换暗色样式。

## 安全与信任边界

- **Catalog 仅保存元数据**：`engine.registerCatalog(catalogId, def)` 仅记录目录的描述性元数据，**不执行授权**。其中的 `components`、`functions` 和 `allowedCallers` 字段不是访问控制列表，应用必须在把外部请求交给引擎之前完成鉴权。支持协议消息格式不代表已通过全部规范一致性校验。
- **输入与渲染过滤**：屏蔽 `__proto__`、`constructor`、`prototype` 等原型链污染路径，使用 `isSafeRegex` 拦截高回溯风险的正则规则，并在渲染前清理危险 URL 与 HTML 标签。
- **生命周期清理**：组件 `detached` 时会取消待执行的帧刷新、解绑引擎监听并销毁音频实例；`engine.destroy()` 会以 `DISPOSED` 终止未完成的异步 RPC。

## API 参考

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

完整 TypeScript 类型定义见 [miniprogram/index.d.ts](miniprogram/index.d.ts) 和 [index.d.ts](index.d.ts)。

### `<a2ui-surface>`

**属性与方法**

| 名称 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `surfaceId` | `String` | `""` | 绑定的目标 surface ID |
| `conversationId` | `String` | `""` | 会话 ID，变更时重置本地视图状态 |
| `sessionId` | `String` | `""` | 会话 ID，变更时重置本地视图状态 |
| `renderTree` | `Object` | `null` | 独立模式下直接传入的渲染树 |
| `messages` | `Array` | `[]` | 声明式 A2UI 消息流输入 |
| `emptyHint` | `String` | `""` | 空画布提示文案 |
| `darkMode` | `Boolean` | `false` | 开启 `.a2ui-dark` 暗色样式 |
| `setEngine(engine)` | `Method` | - | 绑定外部 `A2UIEngine` 实例 |
| `setRenderTree(tree)` | `Method` | - | 直接更新渲染树 |
| `resetSession()` | `Method` | - | 重置本地 UI 状态并保留已绑定的引擎 |
| `clear(keepExternalEngine)` | `Method` | - | 清空渲染树、音频实例与本地状态 |

**事件**

| 事件 | `e.detail` | 说明 |
| :--- | :--- | :--- |
| `bind:action` | `{ surfaceId, componentId, action, eventMessage }` | 触发组件动作时派发 |
| `bind:inputChange` | `{ surfaceId, componentId, path, value }` | 表单输入变化时派发 |
| `bind:rendered` | `{ surfaceId }` | 画布完成一次渲染更新后派发 |
| `bind:outbound` | 出站协议消息 | 画布或所绑定引擎产生出站消息时派发 |
| `bind:error` | `{ version, error }` | 协议校验或运行期异常时派发 |

## 开发与测试

```bash
npm run lint           # 运行 oxlint 代码检查
npm run typecheck      # 运行 TypeScript 声明类型检查
npm test               # 运行单元、组件目录、安全、性能与仿真测试
npm run test:sim       # 运行无头表面自动化测试
npm run test:simulate  # 运行 miniprogram-simulate 组件 E2E 测试
npm run test:e2e       # 运行微信开发者工具真实自动化 E2E 测试（strict 模式）
npm run bench          # 运行逻辑层性能基准脚本
```

目录结构与模板生成说明见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 开源协议

[MIT](LICENSE)
