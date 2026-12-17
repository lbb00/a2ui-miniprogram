# Custom Chart & Foundation Catalog Dispatcher Example

Zero-dependency example showing how a host MiniProgram wires `generic:a2ui-custom-node="custom-dispatcher"` on `<a2ui-surface>` to:

1. Render custom data visualizations (`BarChart`, `LineChart`, `VegaChart`) with pure MiniProgram flex views and tap action reporting via `a2uiCustomBehavior`.
2. Delegate A2UI Foundation Catalog components (`Switch`, `SegmentedButton`, `Banner`, `Badge`, `ProgressIndicator`, `Dialog`, `Search`, `RadioButton`, `Datepicker`, `Timepicker`, `OptionSelector`, `Chips`, `IconButton`, `ButtonGroup`) to `<a2ui-foundation-node>`.

## 1. Register Catalog and Chart Components on `A2UIEngine`

```javascript
const { A2UIEngine } = require('a2ui-miniprogram');
const { registerFoundationCatalog } = require('a2ui-miniprogram/miniprogram/catalogs/foundation');

const engine = new A2UIEngine();

// Opt in to Foundation Catalog v1.0-alpha (14 custom components + 17 functions)
registerFoundationCatalog(engine);

// Register host chart components
engine.registerComponent('BarChart');
engine.registerComponent('LineChart');
engine.registerComponent('VegaChart');
```

## 2. Declare the Generic Dispatcher in Page JSON & WXML

```json
{
  "usingComponents": {
    "a2ui-surface": "a2ui-miniprogram/components/a2ui-surface/a2ui-surface",
    "custom-dispatcher": "./components/custom-dispatcher/custom-dispatcher"
  }
}
```

```html
<a2ui-surface
  surfaceId="analytics_dashboard"
  generic:a2ui-custom-node="custom-dispatcher"
  bind:action="onSurfaceAction"
  bind:inputChange="onSurfaceInput"
/>
```

## 3. Sample A2UI v1.0 Stream Combining Charts & Foundation Components

```json
[
  {
    "version": "v1.0",
    "createSurface": {
      "surfaceId": "analytics_dashboard",
      "dataModel": {
        "range": "7d",
        "autoRefresh": true,
        "sales": [
          { "label": "Mon", "value": 120 },
          { "label": "Tue", "value": 185 },
          { "label": "Wed", "value": 150 },
          { "label": "Thu", "value": 240 }
        ]
      },
      "components": [
        {
          "id": "root",
          "component": "Column",
          "children": ["notice", "range_seg", "sales_chart", "refresh_switch"]
        },
        {
          "id": "notice",
          "component": "Banner",
          "title": "Live Metrics",
          "text": "Tap any bar to inspect daily breakdown.",
          "containerColor": "sys-color-info"
        },
        {
          "id": "range_seg",
          "component": "SegmentedButton",
          "value": { "@path": "/range" },
          "options": [
            { "value": "7d", "labelText": "7 Days" },
            { "value": "30d", "labelText": "30 Days" }
          ]
        },
        {
          "id": "sales_chart",
          "component": "BarChart",
          "title": "Weekly Revenue",
          "data": { "@path": "/sales" },
          "action": {
            "event": { "name": "select_chart_bar" }
          }
        },
        {
          "id": "refresh_switch",
          "component": "Switch",
          "label": "Auto Refresh",
          "checked": { "@path": "/autoRefresh" }
        }
      ]
    }
  }
]
```
